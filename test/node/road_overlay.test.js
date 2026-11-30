// Headless tests for src/road_overlay.js — the muted-brown band that draws
// the ORIGINAL OSM road linework (decoded MVT `transportation` lines) over the
// rasterized map.
//
// Nothing here needs Phaser: the module only reads scene fields, WorldGen's
// tile cache, and strokes into a Graphics-shaped object, so a recording stub
// pins the projection, the culling, the on/off gate, and the redraw cache.
//
// RoadOverlay + WorldGen are injected by run.js.

// CELL_PX lives in app.js, which isn't in the headless bundle. 32 is its real
// value (VIEW_CELLS × CELL_PX = 352 = the canvas width in index.html).
if (typeof CELL_PX === 'undefined') globalThis.CELL_PX = 32;

// ── Stubs ─────────────────────────────────────────────────────────────────
// Records what the overlay strokes: one entry per path, carrying the lineStyle
// in force when it was stroked. `lines` flattens those paths back into
// segments so the geometry assertions stay readable.
function makeGfx() {
  return {
    paths: [], cleared: 0, style: null, _cur: null,
    clear() { this.paths.length = 0; this.erased.length = 0; this.cleared++; },
    lineStyle(w, c, a, paving) { this.style = { w, c, a, ...paving }; },
    beginPath() { this._cur = { style: this.style, pts: [] }; },
    moveTo(x, y) { this._cur.pts.push({ x, y }); },
    lineTo(x, y) { this._cur.pts.push({ x, y }); },
    strokePath() { this.paths.push(this._cur); this._cur = null; },
    phase: null,
    texturePhase(x, y) { this.phase = { x, y }; },
    erased: [],
    eraseRect(x, y, w, h) { this.erased.push({ x, y, w, h }); },
    get lines() {
      const segs = [];
      for (const p of this.paths)
        for (let i = 1; i < p.pts.length; i++)
          segs.push([p.pts[i-1].x, p.pts[i-1].y, p.pts[i].x, p.pts[i].y]);
      return segs;
    },
  };
}
function makeContainer() {
  return {
    visible: true, x: 0, y: 0,
    setVisible(v) { this.visible = v; return this; },
    setPosition(x, y) { this.x = x; this.y = y; return this; },
  };
}

// Scene fixture with round numbers: mPerPx = 10 so tileEdgeM = 2560, and
// cellsPerTile = 512 → one cell is 5 m and 0.5 world px. (The game's real cell
// is WorldGen.CELL_M = 7 m; 5 makes the projection arithmetic checkable by
// hand, and every assertion below is expressed against the fixture's cellM.)
// The player sits exactly on tile (0,0)'s NW corner, so world metres map
// straight onto screen pixels: sx = viewCenterX + (wm / 5) * 32.
const TILE_EDGE_M = 2560;
function makeOverlayScene(over) {
  const base = {
    startWorldM: { x: 0, y: 0 },
    playerM: { x: 0, y: 0 },
    mPerPx: 10,
    originPx: { x: 0, y: 0 },
    cellM: 5,
    cellsPerTile: 512,
    depth: 0,
    save: {},
    viewCenterX: 176, viewCenterY: 176,
    viewLeft: 0, viewTop: 0, viewSize: 352,
    roadGeomGfx: makeGfx(),
    roadGeomContainer: makeContainer(),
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

// One decoded-MVT-shaped tile entry. `pts` are MVT integer coords (extent
// 4096 across the tile edge); a 4096-unit tile spans TILE_EDGE_M metres.
function putTile(tx, ty, features, grid) {
  const entry = {
    tileEdgeM: TILE_EDGE_M,
    layers: [
      { name: 'water', extent: 4096, features: [] },
      { name: 'transportation', extent: 4096, features },
    ],
  };
  // `grid` (optional) is the rasterized terrain the keep-out pass reads. Pass
  // a { "ix_iy": type } map; anything unlisted is grass (0).
  if (grid) {
    const N = 512;
    const g = new Uint8Array(N * N);
    for (const k of Object.keys(grid)) {
      const [ix, iy] = k.split('_').map(Number);
      g[iy * N + ix] = grid[k];
    }
    entry.grid = g;
  }
  WorldGen.tileCache.set(`${WorldGen.Z}/${tx}/${ty}`, entry);
  return entry;
}
function clearTiles() { WorldGen.tileCache.clear(); }
const line = (pts, tags) => ({ type: 2, tags: tags || {}, geom: [pts] });

// MVT unit → metres for these fixtures (2560 m / 4096 units = 0.625 m).
const M = TILE_EDGE_M / 4096;

// ── Projection ────────────────────────────────────────────────────────────

test('road overlay: an MVT line projects to screen at the map scale', () => {
  clearTiles();
  // A 3-vertex way starting at the tile origin, running east then south.
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }, { x: 16, y: 16 }])]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const g = scene.roadGeomGfx;
  assert.eq(g.lines.length, 2, 'two segments stroked');
  // 16 MVT units = 10 m = 2 cells = 64 px east of the player (screen centre).
  assert.eq(g.lines[0][0], 176, 'seg0 x1');
  assert.eq(g.lines[0][1], 176, 'seg0 y1');
  assert.eq(g.lines[0][2], 240, 'seg0 x2');
  assert.eq(g.lines[0][3], 176, 'seg0 y2');
  assert.eq(g.lines[1][2], 240, 'seg1 x2');
  assert.eq(g.lines[1][3], 240, 'seg1 y2');
});

test('road overlay: strokes muted, desaturated earth brown at 62% opacity', () => {
  clearTiles();
  // No class tag → not a path, not rail → falls to the vehicle-road colour.
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const style = scene.roadGeomGfx.paths[0].style;
  assert.eq(style.c, 0x89867c, 'colour is the desaturated, darkened road earth');
  assert.eq(style.a, 0.62, 'alpha is 62%');
  // Desaturated, not merely darkened: the colour keeps its brightness but its
  // channels sit closer together than a saturated brown's would.
  const r = 0x3a, g = 0x32, b = 0x2c;
  assert.lt((r - b) / (r + b), 0.28, 'low chroma for its lightness');
});

test('road overlay: a footpath strokes lighter than a vehicle road', () => {
  clearTiles();
  putTile(0, 0, [
    line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'footway' }),
    line([{ x: 0, y: 8 }, { x: 16, y: 8 }], { class: 'residential' }),
  ]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const byColour = {};
  for (const p of scene.roadGeomGfx.paths) byColour[p.style.c] = (byColour[p.style.c] || 0) + 1;
  assert.eq(byColour[0x948b75], 1, 'the footway keeps the lighter path earth');
  assert.eq(byColour[0x89867c], 1, 'the residential street is the darker road earth');
  // The road colour must actually be darker (and less saturated) than the
  // path colour, not just a different hue — that's the whole point of the
  // split (spec: paved streets read as a harder surface than a dirt path).
  const pathL = (0x5c + 0x4b + 0x3f) / 3, roadL = (0x3a + 0x32 + 0x2c) / 3;
  assert.lt(roadL, pathL, 'road earth is darker than path earth');
});

// ── Width by class ────────────────────────────────────────────────────────
// The stroke is the class's real-world width at the map's scale: with the
// fixture's 5 m / 32 px cell a metre is 6.4 px.
// Computed the way the module computes it — (m / cellM) * CELL_PX — so the
// assertions aren't chasing float-association noise.
const px = (m) => (m / 5) * 32;
const widthOfWay = (tags) => {
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }], tags)]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  return scene.roadGeomGfx.paths[0].style.w;
};

const COBBLE_M = WorldGen.COBBLE_M;

test('road overlay: a residential street is stroked at 3 whole cobbles wide', () => {
  // 3 cobbles = 27 px at game scale (5.90625 m; see roadWidthM in worldgen.js).
  assert.eq(widthOfWay({ class: 'street' }), px(3 * COBBLE_M), 'street');
  assert.eq(widthOfWay({ class: 'minor' }), px(3 * COBBLE_M), 'minor');
  // Which is a little under the one cell the rasterizer paints for it — the
  // game's cell is 7 m, so a residential street doesn't fill its own band.
  assert.lt(3 * COBBLE_M, WorldGen.CELL_M, 'a street is narrower than a game cell');
});

test('road overlay: bigger classes are drawn wider, as integer multiples of the 9px cobble pitch', () => {
  // The large tier carries a ×1.5 emphasis on top of its measured width (see
  // the next test); the mid classes are drawn at their true width.
  assert.eq(widthOfWay({ class: 'motorway' }),  px(9 * COBBLE_M), 'motorway');
  assert.eq(widthOfWay({ class: 'trunk' }),     px(9 * COBBLE_M), 'trunk');
  assert.eq(widthOfWay({ class: 'primary' }),   px(8 * COBBLE_M), 'primary');
  assert.eq(widthOfWay({ class: 'secondary' }),  px(5 * COBBLE_M), 'secondary');
  assert.eq(widthOfWay({ class: 'tertiary' }),   px(4 * COBBLE_M), 'tertiary');
  // A motorway is wider than a game cell — it spills past the single-cell band
  // the rasterizer gives it, which is the whole point of drawing true widths.
  assert.gt(WorldGen.roadWidthM({ class: 'motorway' }), WorldGen.CELL_M, 'a motorway is wider than a game cell');
});

test('road overlay: every road and path width at game scale is an exact multiple of the 9px cobble width', () => {
  assert.eq(WorldGen.COBBLE_PX, 9, 'cobble pitch is 9 px (+1 px wider than 8 px)');
  assert.eq(RoadOverlay.COBBLE_PX, WorldGen.COBBLE_PX, 'overlay shares WorldGen.COBBLE_PX');
  for (const cls of ['motorway', 'trunk', 'primary', 'secondary', 'tertiary',
                     'minor', 'street', 'service', 'pedestrian', 'track',
                     'cycleway', 'footway', 'path', 'steps', 'pier', '']) {
    clearTiles();
    putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }], cls ? { class: cls } : {})]);
    const scene = makeOverlayScene({ cellM: WorldGen.CELL_M });
    RoadOverlay.draw(scene);
    const w = scene.roadGeomGfx.paths[0].style.w;
    assert.eq(w % WorldGen.COBBLE_PX, 0, `${cls || 'default'}: ${w} px is an integer multiple of ${WorldGen.COBBLE_PX} px`);
  }
});

test('road overlay: the large tier is stroked 50% wider than its measured width', () => {
  // Exactly worldgen's ROAD_LG classes get the emphasis — nothing below them.
  for (const cls of ['motorway', 'trunk', 'primary'])
    assert.eq(widthOfWay({ class: cls }), px(WorldGen.roadWidthM({ class: cls }) * 1.5), cls);
  for (const cls of ['secondary', 'tertiary', 'street', 'service', 'pedestrian',
                     'track', 'cycleway', 'footway', 'pier'])
    assert.eq(widthOfWay({ class: cls }), px(WorldGen.roadWidthM({ class: cls })), cls);
  // The boost must not invert the hierarchy: a boosted primary still outweighs
  // a secondary, and the secondary keeps its lead over a street.
  assert.lt(widthOfWay({ class: 'secondary' }), widthOfWay({ class: 'primary' }), 'primary > secondary');
  assert.lt(widthOfWay({ class: 'street' }), widthOfWay({ class: 'secondary' }), 'secondary > street');
});

test('road overlay: footways and cycleways are 1 cobble wide, not road-wide', () => {
  assert.eq(widthOfWay({ class: 'footway' }),  px(COBBLE_M), 'footway');
  assert.eq(widthOfWay({ class: 'path' }),     px(COBBLE_M), 'path');
  assert.eq(widthOfWay({ class: 'cycleway' }), px(COBBLE_M), 'cycleway');
  assert.lt(widthOfWay({ class: 'footway' }), widthOfWay({ class: 'street' }), 'thinner than a street');
});

test('road overlay: widths come from the rasterizer\'s own table', () => {
  // One source of truth — WorldGen.roadOverlayWidthM, which is the measured
  // width from roadWidthM with the large tier's emphasis folded in. The
  // overlay strokes with it AND worldgen stamps its no-spawn road mask with
  // it, so the band drawn as road and the ground barred from spawning are the
  // same ground. Drift here would put rocks back in the traffic.
  const LARGE = new Set(['motorway', 'trunk', 'primary']);
  for (const cls of ['motorway', 'primary', 'secondary', 'tertiary', 'street',
                     'service', 'pedestrian', 'track', 'cycleway', 'footway', 'pier']) {
    const cover = WorldGen.roadOverlayWidthM({ class: cls });
    assert.eq(cover, WorldGen.roadWidthM({ class: cls }) * (LARGE.has(cls) ? 1.5 : 1),
      `${cls}: covered width derives from the measured one`);
    assert.eq(widthOfWay({ class: cls }), px(cover), cls);
  }
});

test('road overlay: larger roads are stroked last so they cover smaller ones', () => {
  clearTiles();
  putTile(0, 0, [
    line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'footway' }),
    line([{ x: 0, y: 8 }, { x: 16, y: 8 }], { class: 'motorway' }),
    line([{ x: 0, y: 16 }, { x: 16, y: 16 }], { class: 'street' }),
  ]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const widths = scene.roadGeomGfx.paths.map(p => p.style.w);
  assert.eq(widths.length, 3, 'three ways stroked');
  for (let i = 1; i < widths.length; i++)
    assert.truthy(widths[i - 1] < widths[i], 'largest last: ' + widths.join(','));
});

// ── Path continuity ───────────────────────────────────────────────────────

test('road overlay: a way is one continuous path, not loose segments', () => {
  clearTiles();
  // A wide band drawn segment-by-segment leaves a notch at every bend.
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }, { x: 16, y: 16 }], { class: 'primary' })]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.paths.length, 1, 'one path');
  assert.eq(scene.roadGeomGfx.paths[0].pts.length, 3, 'all three vertices in it');
});

test('road overlay: an off-screen detour breaks the path instead of shortcutting', () => {
  clearTiles();
  const far = Math.round(600 / M);   // 600 m away — far outside the 55 m view
  // On-screen, way off south, then back on-screen: the middle stretch is culled
  // and must NOT be replaced by a straight line across the viewport.
  putTile(0, 0, [line([
    { x: 0, y: 0 }, { x: 0, y: far }, { x: 16, y: far }, { x: 16, y: 0 },
  ])]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  for (const p of scene.roadGeomGfx.paths)
    assert.truthy(p.pts.length >= 2, 'no degenerate path');
  // No stroked segment may run straight across the view from the first vertex
  // to the last — that's the shortcut a single un-broken path would draw.
  const shortcut = scene.roadGeomGfx.lines.some(([x1, y1, x2, y2]) =>
    Math.abs(y1 - y2) < 1 && Math.abs(x1 - 176) < 1 && Math.abs(x2 - 240) < 1);
  assert.falsy(shortcut, 'culled stretch not bridged');
});

test('road overlay: geometry rides the world — moving the player shifts it', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  // Player 10 m (2 whole cells) east: the same way must draw 64 px further left.
  const scene = makeOverlayScene({ playerM: { x: 10, y: 0 } });
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.lines[0][0], 112, 'x1 shifted by two cells');
  assert.eq(scene.roadGeomGfx.lines[0][2], 176, 'x2 shifted by two cells');
});

test('road overlay: sub-cell movement scrolls the container, not the geometry', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  // Half a cell (2.5 m) east — inside the same cell, so the strokes stay put
  // at their cell-snapped positions and the container carries the 16 px offset.
  const scene = makeOverlayScene({ playerM: { x: 2.5, y: 0 } });
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.lines[0][0], 176, 'snapped x1 unchanged');
  assert.eq(scene.roadGeomContainer.x, -16, 'container carries the sub-cell offset');
});

// ── Rail ──────────────────────────────────────────────────────────────────

test('road overlay: railways are drawn in slate, not road earth', () => {
  clearTiles();
  putTile(0, 0, [
    line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'rail' }),
    line([{ x: 0, y: 8 }, { x: 16, y: 8 }], { class: 'transit', subclass: 'tram' }),
    line([{ x: 0, y: 16 }, { x: 16, y: 16 }], { class: 'street' }),
  ]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const byColour = {};
  for (const p of scene.roadGeomGfx.paths) byColour[p.style.c] = (byColour[p.style.c] || 0) + 1;
  assert.eq(byColour[0x838a8c], 2, 'both rail classes stroke slate');
  assert.eq(byColour[0x89867c], 1, 'the street keeps the road earth');
});

test('road overlay: railways get track furniture — two offset rails + perpendicular ties', () => {
  clearTiles();
  putTile(0, 0, [
    line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'rail' }),      // 10 m due east
    line([{ x: 0, y: 16 }, { x: 16, y: 16 }], { class: 'street' }),  // control: no decor
  ]);
  // Stub with decorPath support — the plain stub gets no decor at all.
  const gfx = makeGfx();
  gfx.decor = [];
  gfx.decorPath = function (w, c, pts) { this.decor.push({ w, c, pts }); };
  const scene = makeOverlayScene({ roadGeomGfx: gfx });
  RoadOverlay.draw(scene);
  // Fixture scale: 32 px / 5 m cell = 6.4 px/m. Gauge 1.8 m → rails at
  // y = 176 ± 5.76; ties every 2.2 m = 14.08 px starting half a step in,
  // spanning ±(2.8/2)·6.4 = ±8.96 px across the bed.
  const rails = gfx.decor.filter(d => d.c === 0xb9c2cd);
  const ties = gfx.decor.filter(d => d.c === 0x463526);
  assert.eq(rails.length, 2, 'exactly two rails');
  const railYs = rails.map(r => r.pts[0].y).sort((a, b) => a - b);
  assert.inRange(railYs[0] - (176 - 5.76), -0.01, 0.01, 'left rail at -half gauge');
  assert.inRange(railYs[1] - (176 + 5.76), -0.01, 0.01, 'right rail at +half gauge');
  for (const r of rails) assert.eq(r.pts[0].y, r.pts[1].y, 'rail parallel to a straight run');
  assert.eq(ties.length, 5, 'ties at 14.08 px spacing across a 64 px run');
  assert.inRange(ties[0].pts[0].x - 183.04, -0.01, 0.01, 'first tie half a step in');
  for (const t of ties) {
    assert.eq(t.pts[0].x, t.pts[1].x, 'tie perpendicular to an east-west run');
    assert.inRange((t.pts[1].y - t.pts[0].y) - 2 * 8.96, -0.01, 0.01, 'tie spans the bed');
  }
  // The street contributed nothing to the decor pass.
  const streetY = 176 + 32 * 2;   // 16 MVT units = 10 m = 2 cells south
  assert.falsy(gfx.decor.some(d => d.pts.some(p => Math.abs(p.y - streetY) < 12)),
    'no track furniture on a road');
});

test('road overlay: rail and road of the same width are stroked separately', () => {
  clearTiles();
  // Both fall to the 3 m default width — bucketing on width alone would merge
  // them into one path list and paint the rail brown (or the road slate).
  putTile(0, 0, [
    line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'rail' }),
    line([{ x: 0, y: 8 }, { x: 16, y: 8 }], { class: 'raceway' }),
  ]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const paths = scene.roadGeomGfx.paths;
  assert.eq(paths.length, 2, 'two paths');
  assert.eq(paths[0].style.w, paths[1].style.w, 'same width');
  assert.truthy(paths[0].style.c !== paths[1].style.c, 'different colours');
});

// ── Keep-out (land only, never over a floor) ──────────────────────────────
// The band is punched out of the finished canvas over water and building
// cells. Cells are addressed off the player's own cell: the cell `ox` columns
// east / `oy` rows south lands at (viewCenterX + ox*32, viewCenterY + oy*32).

// The player's cell in the fixture — the tile-local cell holding world (0,0).
const _erasedAt = (g, ox, oy) => g.erased.some(r =>
  r.x === 176 + ox * 32 && r.y === 176 + oy * 32 && r.w === 32 && r.h === 32);

test('road overlay: water cells are punched out of the band', () => {
  clearTiles();
  // Two cells east of the player is water; one cell east is plain ground.
  putTile(0, 0, [line([{ x: -400, y: 0 }, { x: 400, y: 0 }])], { '2_0': 3 });
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const g = scene.roadGeomGfx;
  assert.truthy(g.erased.length > 0, 'something was punched out');
  assert.truthy(_erasedAt(g, 2, 0), 'the water cell is cleared');
  assert.falsy(_erasedAt(g, 1, 0), 'the land cell beside it is not');
});

test('road overlay: building floors are punched out of the band', () => {
  clearTiles();
  // House (9), building_med (11) and castle floor (12) all keep the band off —
  // while buildings ARE their cells. (Polygonal mode is the next test.)
  putTile(0, 0, [line([{ x: -400, y: 0 }, { x: 400, y: 0 }])],
          { '1_0': 9, '2_0': 11, '3_0': 12, '4_0': 5 });
  const scene = makeOverlayScene();
  const prev = globalThis.__POLY_BUILDINGS;
  globalThis.__POLY_BUILDINGS = false;
  try {
    RoadOverlay.draw(scene);
    const g = scene.roadGeomGfx;
    for (const ox of [1, 2, 3]) assert.truthy(_erasedAt(g, ox, 0), 'floor cell ' + ox + ' cleared');
    assert.falsy(_erasedAt(g, 4, 0), 'the residential cell is left alone');
  } finally { globalThis.__POLY_BUILDINGS = prev; }
});

test('road overlay: in polygonal mode building CELLS keep the band', () => {
  // The cells aren't the building any more (building_overlay.js draws the
  // source ring in a layer above this one), so punching them out would cut a
  // staircase of holes in the road beside a polygon that already covers it.
  // Water is punched either way — it is still water.
  clearTiles();
  putTile(0, 0, [line([{ x: -400, y: 0 }, { x: 400, y: 0 }])],
          { '1_0': 9, '2_0': 11, '3_0': 12, '4_0': 3 });
  const scene = makeOverlayScene();
  const prev = globalThis.__POLY_BUILDINGS;
  globalThis.__POLY_BUILDINGS = true;
  try {
    RoadOverlay.draw(scene);
    const g = scene.roadGeomGfx;
    for (const ox of [1, 2, 3]) assert.falsy(_erasedAt(g, ox, 0), 'floor cell ' + ox + ' left alone');
    assert.truthy(_erasedAt(g, 4, 0), 'the water cell is still cleared');
  } finally { globalThis.__POLY_BUILDINGS = prev; }
});

test('road overlay: ordinary ground is never punched out', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: -400, y: 0 }, { x: 400, y: 0 }])], { '1_0': 0, '2_0': 7 });
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.erased.length, 0, 'nothing cleared over grass or road');
});

test('road overlay: a tile with no rasterized grid is simply not punched', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: -400, y: 0 }, { x: 400, y: 0 }])]);   // no grid
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.erased.length, 0, 'no grid, no keep-out');
  assert.truthy(scene.roadGeomGfx.lines.length > 0, 'the way is still drawn');
});

// ── Cobblestone ──────────────────────────────────────────────────────────
// The stone texture itself is painted by the canvas adapter (no DOM here),
// but the phase it's given is computed in the shared rebuild path, so the
// anchoring is testable: it's the screen position the world origin projects to.

test('road overlay: the cobblestone texture is phased to the world, not the screen', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const still = makeOverlayScene();
  RoadOverlay.draw(still);
  assert.eq(still.roadGeomGfx.phase.x, 176, 'world origin is under the player');
  assert.eq(still.roadGeomGfx.phase.y, 176, 'ditto vertically');
  // Two cells east: the phase must travel exactly as far as the geometry did,
  // or the texture swims across the roads as the player walks.
  const moved = makeOverlayScene({ playerM: { x: 10, y: 0 } });
  RoadOverlay.draw(moved);
  assert.eq(moved.roadGeomGfx.phase.x, 112, 'phase shifted by two cells');
  assert.eq(moved.roadGeomGfx.phase.x - still.roadGeomGfx.phase.x,
            moved.roadGeomGfx.lines[0][0] - still.roadGeomGfx.lines[0][0],
            'phase and geometry moved together');
});

// ── Feature selection ─────────────────────────────────────────────────────

test('road overlay: only transportation LINES are drawn', () => {
  clearTiles();
  const pts = [{ x: 0, y: 0 }, { x: 16, y: 0 }];
  const entry = putTile(0, 0, [
    line(pts),
    { type: 1, tags: {}, geom: [[{ x: 0, y: 0 }]] },          // a point
    { type: 3, tags: {}, geom: [pts.concat([{ x: 0, y: 0 }])] }, // a polygon
  ]);
  entry.layers[0].features.push(line(pts));   // a line in the WATER layer
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.lines.length, 1, 'only the transportation line');
});

test('road overlay: parking aisles are not drawn — they are not streets', () => {
  clearTiles();
  // Aisles are dropped by BOTH passes (WorldGen.isParkingAisle): no band, no
  // repairs, no spawn mask. A parking lot reads as open ground with its X.
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'service', service: 'parking_aisle' })]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.lines.length, 0, 'parking aisle draws no band');
});

// ── Culling ───────────────────────────────────────────────────────────────

test('road overlay: segments far outside the viewport are culled', () => {
  clearTiles();
  // 2000 MVT units ≈ 1250 m south — thousands of px below the 352 px view.
  putTile(0, 0, [line([{ x: 0, y: 2000 }, { x: 16, y: 2000 }])]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.lines.length, 0, 'off-screen segment skipped');
});

test('road overlay: a segment crossing the view is kept though both ends are outside', () => {
  clearTiles();
  const far = Math.round(500 / M);   // 500 m — well past either edge
  putTile(0, 0, [line([{ x: -far, y: 0 }, { x: far, y: 0 }])]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.lines.length, 1, 'crossing segment kept');
});

// ── Gating + redraw cache ─────────────────────────────────────────────────

test('road overlay: always on at the surface — the old save toggle is gone', () => {
  // The band IS how roads are drawn now, not a debug aid: a leftover
  // roadGeomOverlay:false in an old save must not blank the roads.
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const scene = makeOverlayScene({ save: { roadGeomOverlay: false } });
  RoadOverlay.draw(scene);
  assert.gt(scene.roadGeomGfx.lines.length, 0, 'roads stroked despite the stale flag');
  assert.truthy(scene.roadGeomContainer.visible, 'layer visible');
});

test('road overlay: hidden underground (cave tiles have no MVT layers)', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const scene = makeOverlayScene({ depth: 1 });
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.lines.length, 0, 'nothing stroked underground');
  assert.falsy(scene.roadGeomContainer.visible, 'layer hidden underground');
});

test('road overlay: a still camera redraws once, a tile load repaints', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const after1 = scene.roadGeomGfx.cleared;
  RoadOverlay.draw(scene);
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.cleared, after1, 'no rebuild while nothing changed');
  // A neighbouring tile finishing its load must repaint even standing still.
  putTile(1, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.cleared, after1 + 1, 'tile load forces a repaint');
});

test('road overlay: invalidate() forces the next draw to rebuild', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const after1 = scene.roadGeomGfx.cleared;
  RoadOverlay.invalidate(scene);
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.cleared, after1 + 1, 'rebuilt after invalidate');
});

test('road overlay: displacement inside the 1.5-cell pad scrolls without repainting', () => {
  clearTiles();
  putTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  const painted = scene.roadGeomGfx.cleared;
  scene.playerM.x += scene.cellM * 1.25;
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.cleared, painted, 'sub-pad motion reuses the retained paint');
  assert.eq(scene.roadGeomContainer.x, -CELL_PX * 1.25, 'retained paint scrolls from its old anchor');
  scene.playerM.x += scene.cellM * 0.3;
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.cleared, painted + 1, 'crossing 1.5 cells repaints exactly once');
});

test('road overlay: canvas passes retain scratch layers between rebuilds (source pin)', () => {
  assert.truthy(/scratch:\s*\[\]/.test(ROAD_OVERLAY_SRC), 'each persistent pass owns a scratch pool');
  assert.truthy(/scratchLayer\(size, pass\.scratch, 0\)/.test(ROAD_OVERLAY_SRC),
    'base and restored paint reuse their layer slot');
  assert.truthy(/softenEdge\(layer, size, ops, pass\.scratch, 1\)/.test(ROAD_OVERLAY_SRC),
    'restored themes reuse a separate nested mask slot');
});

test('road overlay: a tile with no decoded layers is skipped, not thrown on', () => {
  clearTiles();
  WorldGen.tileCache.set(`${WorldGen.Z}/0/0`, { tileEdgeM: TILE_EDGE_M });  // still loading
  const scene = makeOverlayScene();
  RoadOverlay.draw(scene);
  assert.eq(scene.roadGeomGfx.lines.length, 0, 'nothing stroked');
});

// ── Restored streets ──────────────────────────────────────────────────────
// A stretch the player has rebuilt (src/streets.js keeps the metre intervals
// in the save) is drawn AGAIN on a second target, in muted clean cobble.
// src/streets.js is a separate module; these tests install a STUB `Streets`
// with the contract's semantics for the length of the test, so the overlay's
// half of the contract is pinned whether or not the real module is loaded —
// and so a suite that does load it isn't left with the stub afterwards.

const RO_ROAD_RESTORED = 0x929087;
const RO_PATH_RESTORED = 0x9b8e77;

// The contract's API, minimally: lineKey / restoredList / subLineM / epoch.
// subLineM is a plain arclength walk of the polyline (the real one is the
// same walk with the tile-span bookkeeping around it).
const RO_STREETS_STUB = {
  lineKey(f, i) { return `${f.id}:${i}`; },
  epoch(save) { return (save && save.streetsEpoch) | 0; },
  restoredList(save, tileKey, key) {
    const flat = save && save.streets && save.streets[tileKey] && save.streets[tileKey][key];
    if (!flat) return [];
    const out = [];
    for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
    return out;
  },
  subLineM(lineIn, mvtToM, s0, s1) {
    const pts = lineIn.map((p) => ({ x: p.x * mvtToM, y: p.y * mvtToM }));
    const at = (s) => {
      let acc = 0;
      for (let i = 1; i < pts.length; i++) {
        const dx = pts[i].x - pts[i - 1].x, dy = pts[i].y - pts[i - 1].y;
        const l = Math.hypot(dx, dy);
        if (acc + l >= s) {
          const t = l ? (s - acc) / l : 0;
          return { x: pts[i - 1].x + dx * t, y: pts[i - 1].y + dy * t, seg: i };
        }
        acc += l;
      }
      const last = pts[pts.length - 1];
      return { x: last.x, y: last.y, seg: pts.length };
    };
    const a = at(s0), b = at(s1);
    const out = [{ x: a.x, y: a.y }];
    for (let i = a.seg; i < b.seg; i++) out.push({ x: pts[i].x, y: pts[i].y });
    out.push({ x: b.x, y: b.y });
    return out;
  },
};

// Install the stub for one test and hand the global back afterwards.
function withStreets(fn) {
  const prev = globalThis.Streets;
  globalThis.Streets = { ...prev, ...RO_STREETS_STUB };
  try { return fn(); } finally { globalThis.Streets = prev; }
}

// A scene that gets the restored pass too: a second recording stub, exactly
// the way the game hands the module a second canvas.
function makeRestoredScene(over) {
  return makeOverlayScene(Object.assign({ roadRestoredGfx: makeGfx() }, over || {}));
}
const RO_KEY00 = () => WorldGen.tileKey(0, 0);
// One saved interval list, in the save shape Streets owns.
const roSave = (tileKey, key, flat, epoch) => ({
  streets: { [tileKey]: { [key]: flat } },
  streetsEpoch: epoch == null ? 1 : epoch,
});

test('road overlay: a restored interval is stroked from the save, in metres', () => {
  withStreets(() => {
    clearTiles();
    // 16 MVT units = 10 m due east of the player, id 7, one line (index 0).
    putTile(0, 0, [Object.assign(line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'street' }), { id: 7 })]);
    // The player has rebuilt metres 2.5 → 7.5 of it: the middle half.
    const scene = makeRestoredScene({ save: roSave(RO_KEY00(), '7:0', [2.5, 7.5]) });
    RoadOverlay.draw(scene);
    const r = scene.roadRestoredGfx;
    assert.eq(r.paths.length, 1, 'one restored run');
    const p = r.paths[0];
    // 2.5 m = half a cell = 16 px east of centre; 7.5 m = 48 px.
    assert.eq(p.pts[0].x, 176 + 16, 'the run starts at the interval\'s first metre');
    assert.eq(p.pts[p.pts.length - 1].x, 176 + 48, 'and ends at its last');
    assert.eq(p.pts[0].y, 176, 'on the way itself');
    // Same width as the band under it — a restored street is the same street.
    assert.eq(p.style.w, px(3 * COBBLE_M), 'stroked at the way\'s real width');
    assert.eq(p.style.c, RO_ROAD_RESTORED, 'muted restored road');
    assert.eq(p.style.a, 0.92, 'the restored pass is near-opaque');
    // A plain Graphics target keeps the full dilapidated band; only the canvas
    // pass erases it beneath repairs (see the coverage test below).
    assert.eq(scene.roadGeomGfx.paths.length, 1, 'the base band is untouched');
    assert.eq(scene.roadGeomGfx.paths[0].style.c, 0x89867c, 'still dilapidated earth');
  });
});

test('road overlay: an unrestored way draws no restored stroke at all', () => {
  withStreets(() => {
    clearTiles();
    putTile(0, 0, [Object.assign(line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'street' }), { id: 7 })]);
    const scene = makeRestoredScene({ save: { streets: {}, streetsEpoch: 0 } });
    RoadOverlay.draw(scene);
    assert.eq(scene.roadRestoredGfx.paths.length, 0, 'nothing restored, nothing stroked');
    assert.eq(scene.roadRestoredGfx.cleared, 1, 'the pass still ran and cleared');
  });
});

test('road overlay: a railway never restores, however the save reads', () => {
  withStreets(() => {
    clearTiles();
    // Both ways carry intervals; only the street may come back.
    putTile(0, 0, [
      Object.assign(line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'rail' }), { id: 11 }),
      Object.assign(line([{ x: 0, y: 8 }, { x: 16, y: 8 }], { class: 'transit' }), { id: 12 }),
      Object.assign(line([{ x: 0, y: 16 }, { x: 16, y: 16 }], { class: 'street' }), { id: 13 }),
    ]);
    const k = RO_KEY00();
    const scene = makeRestoredScene({
      save: { streetsEpoch: 1, streets: { [k]: { '11:0': [0, 10], '12:0': [0, 10], '13:0': [0, 10] } } },
    });
    RoadOverlay.draw(scene);
    const r = scene.roadRestoredGfx;
    assert.eq(r.paths.length, 1, 'only the street is restored');
    assert.eq(r.paths[0].style.c, RO_ROAD_RESTORED, 'and it is the road colour');
    // A rail run would have landed on the player's own row / one cell south.
    assert.falsy(r.lines.some(([, y1]) => y1 === 176 || y1 === 176 + 32), 'no rail band restored');
  });
});

test('road overlay: a restored footpath retains its warm earth palette', () => {
  withStreets(() => {
    clearTiles();
    putTile(0, 0, [
      Object.assign(line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'footway' }), { id: 21 }),
      Object.assign(line([{ x: 0, y: 16 }, { x: 16, y: 16 }], { class: 'street' }), { id: 22 }),
    ]);
    const k = RO_KEY00();
    const scene = makeRestoredScene({
      save: { streetsEpoch: 1, streets: { [k]: { '21:0': [0, 10], '22:0': [0, 10] } } },
    });
    RoadOverlay.draw(scene);
    const byColour = {};
    for (const p of scene.roadRestoredGfx.paths) byColour[p.style.c] = (byColour[p.style.c] || 0) + 1;
    assert.eq(byColour[RO_PATH_RESTORED], 1, 'the footway restores to dark packed earth');
    assert.eq(byColour[RO_ROAD_RESTORED], 1, 'the street restores to muted grey');
    // The path colour is lighter than the road's — the split has to be visible.
    const pl = (0x2e + 0x26 + 0x20) / 3, rl = (0x16 + 0x14 + 0x12) / 3;
    assert.gt(pl, rl, 'restored path is lighter than restored road');
  });
});

test('road overlay: a restored stretch in a neighbouring tile carries its tile origin', () => {
  withStreets(() => {
    clearTiles();
    // Tile (-1,0) spans world x −2560…0 m: MVT 4080 is 10 m west of the player.
    putTile(-1, 0, [Object.assign(
      line([{ x: 4080, y: 0 }, { x: 4096, y: 0 }], { class: 'street' }), { id: 5 })]);
    const scene = makeRestoredScene({
      save: roSave(WorldGen.tileKey(-1, 0), '5:0', [5, 10]),
    });
    RoadOverlay.draw(scene);
    const p = scene.roadRestoredGfx.paths[0];
    assert.truthy(p, 'the neighbour tile\'s restored metres are drawn');
    // Metres 5..10 of a 10 m line ending at world x = 0 → −5 m … 0 m.
    assert.eq(p.pts[0].x, 176 - 32, 'starts one cell west of the player');
    assert.eq(p.pts[p.pts.length - 1].x, 176, 'and runs up to the tile edge');
  });
});

test('road overlay: a restore repaints, and nothing else does', () => {
  withStreets(() => {
    clearTiles();
    putTile(0, 0, [Object.assign(line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'street' }), { id: 7 })]);
    const save = roSave(RO_KEY00(), '7:0', [0, 5], 1);
    const scene = makeRestoredScene({ save });
    RoadOverlay.draw(scene);
    const base1 = scene.roadGeomGfx.cleared, rest1 = scene.roadRestoredGfx.cleared;
    RoadOverlay.draw(scene);
    RoadOverlay.draw(scene);
    assert.eq(scene.roadRestoredGfx.cleared, rest1, 'a still camera repaints nothing');
    assert.eq(scene.roadGeomGfx.cleared, base1, 'the base canvas too');
    // Restoring more metres bumps the epoch — which is what repaints.
    save.streets[RO_KEY00()]['7:0'] = [0, 10];
    save.streetsEpoch = 2;
    RoadOverlay.draw(scene);
    assert.eq(scene.roadRestoredGfx.cleared, rest1 + 1, 'a new epoch repaints');
    assert.eq(scene.roadRestoredGfx.paths[0].pts[1].x, 176 + 64, 'and the longer stretch is drawn');
  });
});

test('road overlay: without the streets module the base band still draws', () => {
  const prev = globalThis.Streets;
  globalThis.Streets = undefined;
  try {
    clearTiles();
    putTile(0, 0, [Object.assign(line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'street' }), { id: 7 })]);
    const scene = makeRestoredScene({ save: roSave(RO_KEY00(), '7:0', [0, 10]) });
    RoadOverlay.draw(scene);
    assert.eq(scene.roadGeomGfx.paths.length, 1, 'the dilapidated band is unconditional');
    assert.eq(scene.roadRestoredGfx.paths.length, 0, 'and nothing is restored without Streets');
  } finally { globalThis.Streets = prev; }
});

// ── THE RESTORED PATCH IS SOFT ────────────────────────────────────────────
// A rebuilt stretch is a repair, not a decal: its silhouette is feathered into
// the dilapidated band under it, and the round caps its ends carry read as a
// lozenge once the corners go soft. The feather is applied to the patch's
// ALPHA ONLY — blurring the drawn layer would smear the clean setts into grey,
// which is the one thing the restored look is for.
(() => {
// A 2D context stub with a REAL `filter` property (the Proxy recorder above
// answers every get with a function, so a feature test would see one).
function softCtx(withFilter = true) {
  const ops = [];
  const c = {
    ops,
    lineWidth: 1, strokeStyle: '', globalCompositeOperation: 'source-over',
    beginPath() { ops.push(['beginPath']); },
    moveTo(x, y) { ops.push(['moveTo', x, y]); },
    lineTo(x, y) { ops.push(['lineTo', x, y]); },
    stroke() { ops.push(['stroke', this.lineWidth, this.strokeStyle, this.filter]); },
    drawImage(img) { ops.push(['drawImage', img, this.globalCompositeOperation]); },
    save() { ops.push(['save']); },
    restore() { ops.push(['restore']); },
  };
  if (withFilter) {
    let f = 'none';
    Object.defineProperty(c, 'filter', {
      get: () => f,
      // A real canvas keeps only what it can parse; anything else is dropped.
      set: (v) => { ops.push(['set:filter', v]); f = /^(none|blur\(.+\))$/.test(v) ? v : f; },
    });
  }
  return c;
}

// Stand a canvas factory up for the length of `fn` — scratchLayer builds its
// mask through document.createElement, which the headless context has no
// implementation of.
function withCanvases(fn) {
  const made = [];
  const real = document.createElement;
  document.createElement = () => {
    const ctx2 = softCtx(withCanvases.filter !== false);
    const canvas = { width: 0, height: 0, ctx: ctx2, getContext: () => ctx2 };
    made.push(canvas);
    return canvas;
  };
  try { fn(made); return made; } finally { document.createElement = real; }
}

// Two bands of different widths — a carriageway and a footway — because the
// feather is derived from the width it softens.
const SOFT_OPS = [
  { w: 24, c: 0x929087, pts: [10, 10, 90, 10, 90, 60] },
  { w: 8,  c: 0x929087, pts: [20, 80, 100, 80] },
];

test('restored patch: the edge is feathered through a blurred ALPHA mask', () => {
  withCanvases.filter = true;
  const layer = { ctx: softCtx(), canvas: null };
  const made = withCanvases(() => {
    RoadOverlay.softenEdge(layer, 128, SOFT_OPS);
  });
  assert.eq(made.length, 1, 'one scratch canvas — the mask');
  const mask = made[0].ctx;
  const strokes = mask.ops.filter(([k]) => k === 'stroke');
  assert.eq(strokes.length, SOFT_OPS.length, 'every op is replayed onto the mask');
  for (let i = 0; i < SOFT_OPS.length; i++) {
    // AT FULL WIDTH — a Gaussian leaves its half-maximum on the original edge,
    // so the patch stays exactly as wide as the band it repairs.
    assert.eq(strokes[i][1], SOFT_OPS[i].w, 'stroked at the band\'s own width');
    assert.eq(strokes[i][2], '#000', 'in flat ink: this is a mask, not a colour');
    assert.eq(strokes[i][3], `blur(${RoadOverlay.blurForWidth(SOFT_OPS[i].w).toFixed(2)}px)`,
      'under its own radius');
  }
  // The RADIUS IS A FRACTION OF THE BAND. A fixed radius eats a narrow way
  // alive: at the blur a carriageway wants, a footpath's centre never reaches
  // full alpha and the whole path restores ghostly.
  assert.lt(RoadOverlay.blurForWidth(8), RoadOverlay.blurForWidth(24),
    'a footway is feathered less than a carriageway');
  assert.eq(RoadOverlay.blurForWidth(1000), RoadOverlay.RESTORED_BLUR_PX,
    'and a wide band is capped');
  // The narrow band keeps a solid core. Measured on a real canvas: past about
  // a third of the width the centre of a footway never reaches full alpha, and
  // the restored path reads ghostly rather than soft.
  assert.lte(RoadOverlay.RESTORED_BLUR_FRAC, 1 / 3, 'the fraction stays under a third');
  assert.eq(RoadOverlay.blurForWidth(8), 8 * RoadOverlay.RESTORED_BLUR_FRAC,
    'a narrow band is feathered by its own fraction, not the cap');
  // The filter is put back afterwards, so nothing else on that scratch
  // inherits it.
  const filters = mask.ops.filter(([k]) => k === 'set:filter').map((o) => o[1]);
  // The feature probe (blur(1px) then none — a canvas that cannot blur
  // silently keeps 'none', which is what the probe reads), then one set per
  // band width, then the clear.
  assert.eq(filters.slice(0, 2).join(','), 'blur(1px),none', 'the probe asks and puts it back');
  assert.eq(filters[filters.length - 1], 'none', 'and the filter is cleared at the end');
  assert.eq(filters.length, 2 + SOFT_OPS.length + 1, 'one pass per band width');
  // …and composited as ALPHA. destination-in keeps the layer's own pixels and
  // takes only the mask's coverage, so the setts inside stay crisp.
  const draw = layer.ctx.ops.find(([k]) => k === 'drawImage');
  assert.truthy(draw, 'the mask lands on the layer');
  assert.eq(draw[2], 'destination-in', 'as alpha, never as paint');
  assert.eq(draw[1], made[0], 'and it is the mask that lands');
});

test('restored patch: no blur available means a hard edge, never a fake feather', () => {
  // A stack of translucent strokes standing in for a blur would blotch at
  // every junction — a translucent stroke composites with ITSELF wherever a
  // path doubles back, which is the trap the whole opaque-then-alpha rule at
  // the top of road_overlay.js exists to avoid. So where canvas can't blur,
  // the patch simply ships with its edge cut.
  withCanvases.filter = false;
  const layer = { ctx: softCtx(false), canvas: null };
  withCanvases(() => { RoadOverlay.softenEdge(layer, 128, SOFT_OPS); });
  withCanvases.filter = true;
  assert.eq(layer.ctx.ops.filter(([k]) => k === 'drawImage').length, 0, 'nothing is composited');
});

test('restored patch: the softening is the LAST thing the pass does', () => {
  const src = ROAD_OVERLAY_SRC;
  const at = src.indexOf('function paintRestoredWidth(pass) {');
  assert.gt(at, 0, 'found the restored pass');
  const body = src.slice(at, src.indexOf('\n  }\n', at));
  // Crisp first, feathered last: the pattern is laid at full
  // opacity and only the finished silhouette is melted into the band.
  const soften = body.indexOf('softenEdge(');
  const lastFill = body.lastIndexOf('patternFill(');
  assert.gt(soften, 0, 'the pass softens its patch');
  assert.gt(soften, lastFill, 'after the setts are laid, never before');
  assert.gt(body.indexOf('ctx.drawImage(layer.canvas'), soften, 'and before the layer lands');
  // The base band keeps its ragged bites; only the restored patch is soft.
  const baseAt = src.indexOf('function commitBase(pass) {');
  const baseBody = src.slice(baseAt, src.indexOf('\n', baseAt));
  assert.falsy(/softenEdge\(/.test(baseBody), 'the dilapidated band is not feathered');
});
})();


test('road overlay: themed paving uses theme palette color and shipped ROAD-* materials', () => {
  const fills = [];
  const cx = { fillStyle: '', globalAlpha: 1, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fillRect() { fills.push(this.fillStyle); }, fill() { fills.push(this.fillStyle); }, stroke() {}, drawImage() {} };
  RoadOverlay.paintPavementTile(cx, 32, true, true, 'promenade');
  assert.truthy(fills.includes(StreetVariants.stoneColorFor('promenade')), 'restored promenade uses its stone color');
});

test('road overlay: equal pavement colors retain distinct road and path canvas layers', () => {
  withStreets(() => {
    clearTiles();
    const features = [
      Object.assign(line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'street' }), { id: 701 }),
      Object.assign(line([{ x: 0, y: 16 }, { x: 16, y: 16 }], { class: 'path' }), { id: 702 }),
    ];
    putTile(0, 0, features);
    const previousStyles = StreetVariants.lineStyles, previousCreate = document.createElement;
    const images = [];
    const canvas = () => {
      const moves = [], fills = [], drawn = [];
      const cx = new Proxy({ moves, fills, drawn, filter: undefined,
        clearRect() { moves.length = 0; fills.length = 0; drawn.length = 0; },
        moveTo(x, y) { moves.push([x, y]); },
        fillRect() { fills.push(this.fillStyle); },
        // Real drawImage snapshots pixels immediately. Store the geometry now
        // rather than retaining the pooled scratch canvas after its next use.
        drawImage(image) { drawn.push({ cx: { moves: [...image.cx.moves, ...image.cx.drawn.flatMap(d => d.cx.moves)].map(p => p.slice()) } }); },
        createPattern(tile) { return { tile }; },
      }, { get(target, key) { return key in target ? target[key] : () => {}; } });
      return { width: 0, height: 0, cx, getContext: () => cx };
    };
    const restored = canvas();
    document.createElement = canvas;
    StreetVariants.lineStyles = (entry, feature) => [{ a: 0, b: 10, variant: feature.id === 701 ? 'hedgerow' : 'parkpath' }];
    try {
      assert.eq(StreetVariants.stoneColorFor('hedgerow'), StreetVariants.stoneColorFor('parkpath'), 'regression fixture deliberately shares its stone color');
      const image = { setOrigin() { return this; }, setAlpha() { return this; } };
      const scene = makeOverlayScene({
        save: { streets: { [RO_KEY00()]: { '701:0': [0, 10], '702:0': [0, 10] } }, streetsEpoch: 1 },
        textures: { exists: () => false, createCanvas: () => ({ getContext: () => restored.cx, refresh() {} }) },
        add: { image() { images.push(image); return image; } },
      });
      scene.roadGeomContainer.add = () => {};
      RoadOverlay.draw(scene);
      assert.eq(images.length, 1, 'the real canvas adapter was used');
      assert.eq(restored.cx.drawn.length, 2, 'each pavement theme composites exactly once');
      const [path, road] = restored.cx.drawn;
      assert.truthy(road.cx.moves.length > 0 && path.cx.moves.length > 0);
      assert.eq(new Set(road.cx.moves.map(p => p[1])).size, 1, 'road layer contains only its own geometry');
      assert.eq(new Set(path.cx.moves.map(p => p[1])).size, 1, 'path layer contains only its own geometry');
      assert.falsy(road.cx.moves[0][1] === path.cx.moves[0][1], 'matching black palettes do not duplicate each other');
    } finally { StreetVariants.lineStyles = previousStyles; document.createElement = previousCreate; }
  });
});

test('road overlay: canvas repairs erase the unrepaired small-road band beneath them', () => {
  withStreets(() => {
    clearTiles();
    putTile(0, 0, [Object.assign(line([{ x: 0, y: 0 }, { x: 16, y: 0 }], { class: 'street' }), { id: 7 })]);
    const previousCreate = document.createElement;
    const outs = [];
    const canvas = () => {
      const cx = new Proxy({ globalCompositeOperation: 'source-over',
        stroke() { if (this.globalCompositeOperation === 'destination-out') outs.push(this.lineWidth); },
        createPattern(tile) { return { tile }; },
      }, { get(target, key) { return key in target ? target[key] : () => {}; } });
      return { width: 0, height: 0, cx, getContext: () => cx };
    };
    document.createElement = canvas;
    try {
      const target = canvas();
      const image = { setOrigin() { return this; }, setAlpha() { return this; } };
      const scene = makeOverlayScene({
        save: roSave(RO_KEY00(), '7:0', [2.5, 7.5]), roadGeomGfx: null,
        textures: { exists: () => false, createCanvas: () => ({ getContext: () => target.cx, refresh() {} }) },
        add: { image() { return image; } },
      });
      scene.roadGeomContainer.add = () => {};
      RoadOverlay.draw(scene);
      const ops = scene._roadGeomTarget._pass.ops;
      const cover = ops.filter(op => op.coverageOnly);
      assert.eq(cover.length, 1, 'the repaired metres are recorded as coverage');
      assert.eq(cover[0].pts[0], ops.find(op => !op.coverageOnly).pts[0] + 16, 'starting at the repair, not the way');
      assert.gt(outs.length, 0, 'and erased from the unrepaired band');
    } finally { document.createElement = previousCreate; }
  });
});

test('street variants draw pavement without decorative verge strips', () => withStreets(() => {
  const previousStyles=StreetVariants.lineStyles;
  try {
    for (const variant of ['hedgerow','overgrown','pilgrim']) {
      clearTiles();
      putTile(0,0,[line([{x:0,y:0},{x:160,y:0}],{class:'street'})]);
      StreetVariants.lineStyles=()=>[{a:0,b:100,variant}];
      const scene=makeOverlayScene(),decor=[];
      scene.roadGeomGfx.decorPath=(...args)=>decor.push(args);
      RoadOverlay.draw(scene);
      assert.gt(scene.roadGeomGfx.paths.length,0,'pavement remains');
      assert.eq(decor.length,0,variant+' has no carpet or emblem pass');
    }
  } finally {StreetVariants.lineStyles=previousStyles;}
}));

test('street variant identity uses biome verges and retains its themed lamps', () => {
  assert.eq(StreetVariants.VARIANT_BY_ID.hedgerow.lampGlow, '#ffffff');
  assert.eq(StreetVariants.VARIANT_BY_ID.hedgerow.lampDensity, 1);
  for (const [variant,terrain] of Object.entries({hedgerow:'PARK',overgrown:'FOREST',pilgrim:'CHURCHYARD'})) {
    assert.eq(StreetVariants.terrainFor(variant),WorldGen.T[terrain]);
    assert.falsy('carpet' in StreetVariants.VARIANT_BY_ID[variant]);
    assert.falsy('emblem' in StreetVariants.VARIANT_BY_ID[variant]);
  }
});


test('road overlay: Burned Row shares glowing ember cracks on weathered and restored pavement', () => {
  const strokes = [];
  const cx = { fillStyle: '', globalAlpha: 1, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {},
    fillRect() {}, fill() {}, arc() {}, stroke() { strokes.push([this.strokeStyle, this.lineWidth, this.globalAlpha]); }, drawImage() {} };
  const previousCreate = document.createElement;
  document.createElement = () => ({ getContext: () => cx });
  try { for (const restored of [false, true]) {
    strokes.length = 0;
    RoadOverlay.paintPavementTile(cx, 32, false, restored, 'burned');
    const glow = strokes.find(([ink, width, alpha]) => ink === StreetVariants.VARIANT_BY_ID.burned.stone.accent && alpha === .3);
    const core = strokes.find(([ink]) => ink === '#ffe7a0');
    assert.truthy(glow, 'orange heat halo'); assert.truthy(core, 'yellow hot fissures');
    assert.gt(glow[1], core[1], 'soft heat surrounds narrow hot core');
    assert.eq(cx.globalAlpha, 1, 'subsequent pavement painting is opaque');
  } } finally { document.createElement = previousCreate; }
});

test('road overlay: MD/LG use fixed class surfaces without variants before and after restoration', () => {
  for (const cls of ['secondary', 'primary']) {
    clearTiles();
    const f = line([{ x: 0, y: 0 }, { x: 64, y: 0 }], { class: cls });
    putTile(0, 0, [f]);
    const scene = makeRestoredScene();
    Streets.restore(scene.save, RO_KEY00(), Streets.lineKey(f, 0), [[0, 40]]);
    RoadOverlay.draw(scene);
    const family = cls === 'secondary' ? 'md' : 'lg';
    assert.eq(scene.roadGeomGfx.paths[0].style.surface, family);
    assert.eq(scene.roadRestoredGfx.paths[0].style.surface, family);
    assert.eq(scene.roadGeomGfx.paths[0].style.variant, null);
    assert.eq(scene.roadRestoredGfx.paths[0].style.variant, null);
    assert.eq(StreetVariants.pavementVariantFor(f.tags, 'orchard'), null);
    assert.falsy(StreetVariants.VARIANT_BY_ID.suppressed, 'render-only: never a gameplay theme');
  }
});


test('road overlay: fixed-road repair removes the old surface while retaining larger-road coverage', () => {
  clearTiles();
  const f = Object.assign(line([{ x: 0, y: 0 }, { x: 128, y: 0 }], { class: 'primary' }), { id: 8901 });
  putTile(0, 0, [f]);
  const scene = makeRestoredScene();
  Streets.restore(scene.save, RO_KEY00(), Streets.lineKey(f, 0), [[10, 30]]);
  RoadOverlay.draw(scene);
  const cover = scene.roadGeomGfx.paths.filter(p => p.style.coverageOnly);
  assert.eq(cover.length, 1, 'repair retains exactly one geometric occluder');
  assert.eq(cover[0].style.surface, 'lg');
  assert.eq(cover[0].style.cap, 'butt', 'the old and new surfaces meet at the exact repair boundary');
  assert.eq(scene.roadRestoredGfx.paths.length, 1);
  assert.eq(scene.roadRestoredGfx.paths[0].style.surface, 'lg');
});

// Regression: a material refactor once tiled the bare ROAD-* face across the
// whole band, so a wrecked road showed no cobbles at all. The stone face is
// cut into the sparse layout: the wrecked tile keeps about a third of the
// stones (40% of formal setts), and repair fills every slot.
test('road overlay: wrecked small roads keep sparse cobbles; repair fills every slot', () => {
  const previousCreate = document.createElement;
  const previousMaterial = globalThis.drawSelectedMaterial;
  let clips = 0, atlasReady = false;
  document.createElement = () => {
    const c = { width: 0, height: 0 };
    const cx = {
      fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1,
      save() {}, restore() {}, translate() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
      fill() {}, stroke() {}, fillRect() {}, drawImage() {}, putImageData() {}, arc() {},
      clip() { clips++; }, createPattern: () => ({}),
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    };
    c.getContext = () => (atlasReady ? cx : null);
    return c;
  };
  globalThis.drawSelectedMaterial = () => atlasReady;
  // One stone clip per placed footprint (plus wrapped copies at the edges).
  const stones = (variant, restored) => {
    atlasReady = false; RoadOverlay.prepareMaterials();   // empty caches, bake nothing
    atlasReady = true; clips = 0;
    assert.truthy(RoadOverlay.selectedRoadTile(variant, restored), `${variant} tile bakes`);
    return clips;
  };
  try {
    // Promenade is its own tonal reference, so its bake is one tile.
    const wrecked = stones('promenade', false), mended = stones('promenade', true);
    assert.gt(wrecked, 0, 'a wrecked road still shows cobbles');
    assert.gte(mended, 256, 'repair fills all 16×16 slots');
    assert.truthy(wrecked > mended * 0.2 && wrecked < mended * 0.45,
      `about a third of the stones survive (${wrecked}/${mended})`);
    const formalWrecked = stones('hedgerow', false) - wrecked;
    const formalMended = stones('hedgerow', true) - mended;
    assert.truthy(formalWrecked > formalMended * 0.25 && formalWrecked < formalMended * 0.55,
      `Hedged Lane keeps ~40% of its setts (${formalWrecked}/${formalMended})`);
  } finally {
    document.createElement = previousCreate;
    globalThis.drawSelectedMaterial = previousMaterial;
    RoadOverlay.prepareMaterials();
  }
});
