// Original OSM road geometry overlay. Fixed MD/LG art is owned by RoadSurfaces.
//
// The world's roads reach the player as CELLS: worldgen rasterizes each
// `transportation` line from the vector tile into a one-cell-wide band of
// ROAD/PATH tiles (see worldgen.js classifyLine / paintLine). That's a lossy
// step — a diagonal way becomes a staircase, two ways closer than a cell weld
// together. This layer draws the SOURCE linework straight from the decoded
// MVT features on top of the map, as a soft brown band, so the rasterized
// roads can be eyeballed against the real ways they came from. Parking-lot
// lanes draw no band: they are cut out of entry.layers before this reads it
// (WorldGen.isLotLane / pruneLotLanesSteps) — a parking lot reads as open
// ground with its treasure X on it, not as asphalt. Railways are drawn in slate
// instead of earth — the
// rasterizer has no rail tier, so without that they'd read as ordinary
// streets — and then dressed as actual TRACK: timber ties across the slate
// ballast and two steel rails along it (see "Train tracks" below).
// The band is punched out over water and over building floors (see
// "Keep-out"), and the layer itself sits UNDER the cobbles, so the stones the
// rasterizer actually laid always read on top of the linework they came from.
//
// Each way is stroked at the width it covers on the ground
// (WorldGen.roadOverlayWidthM — the class's real-world carriageway from
// WorldGen.roadWidthM, with the large tier's weighting applied) drawn to the
// map's scale, so the band covers roughly the ground the road covers: with
// 7 m cells a 5 m residential street is a little under one cell wide, a 12 m
// motorway a little under two. The large tier (motorway / trunk / primary)
// is then drawn 50% wider still, so the trunk network stands out from the
// streets feeding it. A small-stone cobblestone pattern is stamped over the
// finished linework in one pass, giving the bands a paved texture for the
// cost of a single fill (see "Cobblestone" below).
//
// The band is DILAPIDATED by default — cracked, damp, lichened, missing the
// odd stone (see "Weathering") — and the stretches the player has restored
// (src/streets.js: exact float metre intervals along each way, kept in the
// save) are drawn AGAIN on a second canvas above it in clean, muted grey
// cobble with a hairline kerb (see "Restored"), its outline feathered so the
// patch reads as a repair blending into the band rather than a decal laid on
// it. So a street reads as rebuilt exactly as far as the player has rebuilt
// it, down to the metre.
//
// Depends on:
//   scene fields (read-only): roadGeomGfx, roadRestoredGfx (headless only),
//     roadGeomContainer, roadLiveGfx (created here), save,
//     startWorldM, playerM, cellM, cellsPerTile / cellsForRow (coords.js), depth,
//     viewCenterX/Y, viewLeft, viewTop, viewSize
//     helpers: playerToWorldCell(), worldMetersToScreen() (drawLive only)
//   worldgen.js — WorldGen.tileCache, WorldGen.Z, WorldGen.roadOverlayWidthM,
//                 WorldGen.PATH_CLASSES, WorldGen.tileKey,
//                 WorldGen.T / WorldGen.isBuildingTerrain (the keep-out);
//                 per-tile `entry.layers` (the raw decoded MVT layers),
//                 `entry.tileEdgeM`, and `entry.grid` (for the keep-out pass)
//   coords.js — overlayFrame / overlayProjection / timedOverlayRebuild (the
//               camera-anchored draw frame both geometry overlays share)
//   streets.js — Streets.lineKey / restoredList / subLineM / epoch (the
//               restored intervals). OPTIONAL: every use is guarded, so the
//               base pass still draws if the module isn't loaded. The save's
//               `streets` object is NEVER read directly — only through these.
//   sprite_layout.js — SpriteLayout.CELL_PX
//   app.js consts — CELL_PX
//
// Exports as globals:
//   RoadOverlay.draw(scene)      — per-frame entry point (cheap when cached)
//   RoadOverlay.invalidate(scene)— force a rebuild on the next draw
//   RoadOverlay.drawLive(scene, runs) — per-frame overlay strokes (the dwell
//                                  preview + the restore shine), on a Graphics
//   RoadOverlay.paintWeatherTile / paintCleanTile — the two procedural tiles,
//                                  exported so the headless suite can run them
//                                  against a recording 2D context
(function (global) {
  // Warm, muted earth brown rather than black: the ways read as packed track
  // over the biome colours, in the same family as the cobble the rasterizer
  // paints, and the cobblestone texture below needs a quiet base.
  // ROAD_COLOR (carriageways) is desaturated further AND darkened so a paved
  // street reads as a harder surface than a dirt path, not just a wider band.
  const PATH_COLOR = 0x948b75;
  const ROAD_COLOR = 0x89867c;
  const ALPHA = 0.62;    // worn roads stay legible; missing stones carry the decay
  const VARIANT_SHADE_ALPHA = 0.08; // effective opacity beneath Small-road/path cobbles
  const MVT_EXTENT = 4096;

  // WorldGen.PATH_CLASSES itself, so a way that rasterizes as a footpath also
  // overlays as one.
  const PATH_CLASSES = WorldGen.PATH_CLASSES;

  // Rail is not road: the rasterizer has no tier for it, so the overlay says
  // otherwise with cold steel-slate. The
  // classes are OpenMapTiles' rail family (`rail` covers heavy rail and its
  // subclasses; `transit` covers tram / subway / light_rail).
  const RAIL_CLASSES = new Set(['rail', 'transit']);
  const RAIL_COLOR = 0x838a8c;

  // ── Train tracks ─────────────────────────────────────────────────────────
  // A railway is not a paved band. Its slate stroke stays (it reads as the
  // ballast bed once the stone pattern is gravelled over it), but the rebuild
  // also lays TIMBER TIES across the bed and TWO STEEL RAILS along it, so a
  // railway finally looks like one instead of a grey street. The furniture
  // goes through the stroke target's OPTIONAL decorPath: the canvas adapter
  // draws decor after the gravel pass (crisp — no cobble texture, no edge
  // nibble) and before the keep-out erases (so track never crosses water or a
  // floor); a target without decorPath — the headless test stub — just gets
  // the plain band, exactly the pre-tracks look. Sizes are in METRES so the
  // track keeps its proportions at any latitude's cell size.
  const RAIL_GAUGE_M = 1.8;    // rail-to-rail spread — a touch over standard gauge, for legibility
  const TIE_LEN_M = 2.8;       // tie length across the bed
  const TIE_SPACING_M = 2.2;   // one tie every ~2 m of run
  const TIE_W_PX = 2;
  const RAIL_W_PX = 1.5;
  const TIE_COLOR = 0x463526;      // creosote timber
  const RAIL_STEEL = 0xb9c2cd;     // light steel — reads against the slate ballast

  // Offset a polyline sideways by `off` px (+ = left of travel). Per-vertex
  // mitered normals so the two rails stay parallel through bends; the miter is
  // capped at 2× so a hairpin vertex can't fling a rail off the ballast.
  function offsetPolyline(run, off) {
    const n = run.length;
    const segN = [];
    for (let i = 0; i < n - 1; i++) {
      const dx = run[i + 1].x - run[i].x, dy = run[i + 1].y - run[i].y;
      const l = Math.hypot(dx, dy) || 1;
      segN.push({ x: -dy / l, y: dx / l });
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = i > 0 ? segN[i - 1] : segN[0];
      const b = i < n - 1 ? segN[i] : segN[n - 2];
      const sx = a.x + b.x, sy = a.y + b.y;
      const sl = Math.hypot(sx, sy);
      let ox, oy;
      if (sl < 1e-6) { ox = b.x; oy = b.y; }           // 180° reversal — fall back
      else {
        // |a+b| = 2·cos(θ/2), and the miter length is off / cos(θ/2) — so
        // scaling the normalized sum by min(2, 2/|a+b|) is exactly that, capped.
        const scale = Math.min(2, 2 / sl);
        ox = (sx / sl) * scale; oy = (sy / sl) * scale;
      }
      out.push({ x: run[i].x + ox * off, y: run[i].y + oy * off });
    }
    return out;
  }

  function emitRailDecor(scene, g, run, roadWidth) {
    const pxPerM = CELL_PX / scene.cellM;
    const halfGauge = (RAIL_GAUGE_M / 2) * pxPerM;
    const halfTie = (TIE_LEN_M / 2) * pxPerM;
    const tieStep = TIE_SPACING_M * pxPerM;
    let next = tieStep / 2;   // distance along the run to the next tie
    for (let i = 1; i < run.length; i++) {
      const ax = run[i - 1].x, ay = run[i - 1].y;
      let dx = run[i].x - ax, dy = run[i].y - ay;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      dx /= len; dy /= len;
      const nx = -dy, ny = dx;
      while (next <= len) {
        const cx = ax + dx * next, cy = ay + dy * next;
        g.decorPath(TIE_W_PX, TIE_COLOR, [
          { x: cx - nx * halfTie, y: cy - ny * halfTie },
          { x: cx + nx * halfTie, y: cy + ny * halfTie },
        ], 1, roadWidth);
        next += tieStep;
      }
      next -= len;
    }
    g.decorPath(RAIL_W_PX, RAIL_STEEL, offsetPolyline(run, -halfGauge), 1, roadWidth);
    g.decorPath(RAIL_W_PX, RAIL_STEEL, offsetPolyline(run, halfGauge), 1, roadWidth);
  }
  const colorFor = (tags) => {
    const c = (tags && tags.class) || '';
    if (RAIL_CLASSES.has(c)) return RAIL_COLOR;
    if (PATH_CLASSES.has(c)) return PATH_COLOR;
    return ROAD_COLOR;
  };

  // Cells the overlay must not paint over, punched out of the finished canvas
  // (see keepOut below): WATER, so the linework stays on land instead of
  // laying a brown band across a lake wherever a bridge or a shoreline way
  // runs, and the three BUILDING tiers (WorldGen.isBuildingTerrain), whose
  // floors — a house's boards, the castle's court paving — should read as the
  // top surface there rather than having a road drawn across them.
  const WATER_T = WorldGen.T.WATER;

  // The big ways (motorway / trunk / primary, worldgen's ROAD_LG tier) are
  // stroked half again as wide as their carriageway so the road hierarchy
  // stays legible. That weighting lives in WorldGen.roadOverlayWidthM, NOT here: worldgen
  // stamps its no-spawn road mask from the same function, so the ground drawn
  // as road and the ground barred from spawning are the same ground by
  // construction. Widening a band here alone would put rocks back in the
  // traffic.

  // Stroke width for one way: the width it covers on the ground, drawn at the
  // map's own scale (one cell = scene.cellM metres = CELL_PX pixels). No
  // fallback width: a private number here is exactly the drift between "drawn
  // as road" and roadMask that the shared function exists to prevent.
  function widthPxFor(scene, tags) {
    const m = WorldGen.roadOverlayWidthM(tags || {});
    return Math.max(1, (m / scene.cellM) * CELL_PX);
  }

  // Fixed-seed LCG, not Math.random: the pattern tiles are identical every
  // session.
  //
  // NOT textures.js' seededRand: it divides by 0xffffffff rather than 2^32 (so
  // it can return exactly 1.0) and shares no stream with this one; changing
  // either divisor re-rolls the baked tiles. Left apart on purpose.
  function lcg(seed) {
    return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  }

  // ── Cobblestone ──────────────────────────────────────────────────────────
  // ONE small tile of little rounded stones is drawn once, made into a
  // repeating canvas pattern, and painted over the finished network in a
  // SINGLE source-atop fillRect — so it lands only on pixels a way already
  // covers, at one fill per rebuild however many ways are on screen (a
  // patterned strokeStyle per way would pay per stroke and texture joins
  // unevenly). Rebuilds only run on a cell crossing or tile load.
  //
  // Every mark is monochrome black/white at low alpha composited source-atop,
  // so the texture only MODULATES light/dark and never introduces a new hue.
  //
  // Each stone is an IRREGULAR polygon with a plain dark edge and no gloss; a
  // round stone with highlight/shadow dots read as a tray of bubbles.
  const STONE_TILE_PX = SpriteLayout.CELL_PX; // repeat every cell
  const STONE_COLS = 4, STONE_ROWS = 4;    // small stones — a 4×4 grid per tile
  const STONE_GROUT_ALPHA = 0.05;    // dark wash first — the seams between stones
  const STONE_EDGE_ALPHA = 0.10;     // dark outline stroke around each stone
  const STONE_FACE_ALPHA_MIN = 0.03; // per-stone face tone varies within this
  const STONE_FACE_ALPHA_MAX = 0.07; // range so neighbours don't read identical
  // ── Rough edges ──────────────────────────────────────────────────────────
  // A clean vector edge reads as tape over the map, so the silhouette is
  // nibbled, in stroke passes at commit time:
  //   1. the whole network is stroked at its TRUE width — the outer
  //      EDGE_FRINGE_PX of that stroke is the sacrificial fringe;
  //   2. a pre-baked noise tile is pattern-filled over the canvas with
  //      destination-out, eating random bites out of everything;
  //   3. the network is stroked AGAIN at width − EDGE_FRINGE_PX, repairing
  //      every interior pixel. The bites survive only in the outer fringe, so
  //      the edge meanders between the full and the reduced width.
  // The nibble works INWARD from the true width on purpose: the drawn band
  // never exceeds WorldGen.roadOverlayWidthM, so the ground drawn as road
  // stays inside the ground the no-spawn road mask covers (QC rule).
  // The noise tile is world-phased exactly like the cobbles, so the bites sit
  // still on the road as the player walks.
  const EDGE_FRINGE_PX = 6;          // 3px per side — terrain pockets between crisp stone chips
  const EDGE_NOISE_COVERAGE = 0.45;  // fraction of the fringe eaten
  let edgeNoiseCanvas;
  function edgeNoiseTile() {
    if (edgeNoiseCanvas !== undefined) return edgeNoiseCanvas;
    edgeNoiseCanvas = null;
    if (typeof document === 'undefined') return edgeNoiseCanvas;
    const c = document.createElement('canvas');
    c.width = c.height = STONE_TILE_PX;
    const cx = c.getContext('2d');
    if (!cx) return edgeNoiseCanvas;
    // Fixed seed, same reason as the stones: identical bites every session.
    const rnd = lcg(0x9e3779b9);
    // 2×2 blocks, not per-pixel speckle: single-pixel noise erodes the fringe
    // into grey fuzz, while coarser bites leave an edge that visibly meanders.
    // A few 1px singles on top break the blockiness.
    cx.fillStyle = '#000';   // colour is irrelevant to destination-out; alpha is the knife
    for (let by = 0; by < STONE_TILE_PX; by += 2) {
      for (let bx = 0; bx < STONE_TILE_PX; bx += 2) {
        if (rnd() < EDGE_NOISE_COVERAGE) cx.fillRect(bx, by, 2, 2);
      }
    }
    for (let i = 0; i < 48; i++) {
      cx.fillRect(Math.floor(rnd() * STONE_TILE_PX), Math.floor(rnd() * STONE_TILE_PX), 1, 1);
    }
    edgeNoiseCanvas = c;
    return edgeNoiseCanvas;
  }

  const stoneCanvases = {};
  function stoneTile(embers = false) {
    if (stoneCanvases[embers] !== undefined) return stoneCanvases[embers];
    stoneCanvases[embers] = null;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = c.height = STONE_TILE_PX;
    const cx = c.getContext('2d');
    if (!cx) return null;
    const rnd = lcg(0x2f6b4a);
    // Grout wash: a faint dark tone over the whole tile first, so the margin
    // between stones reads as a recessed seam.
    cx.fillStyle = `rgba(0,0,0,${embers ? 0.16 : STONE_GROUT_ALPHA})`;
    cx.fillRect(0, 0, STONE_TILE_PX, STONE_TILE_PX);
    cx.lineWidth = 1;
    const cellW = STONE_TILE_PX / STONE_COLS, cellH = STONE_TILE_PX / STONE_ROWS;
    for (let row = 0; row < STONE_ROWS; row++) {
      for (let col = 0; col < STONE_COLS; col++) {
        // Jitter each stone's centre so the repeat doesn't read as a grid.
        const jx = (rnd() - 0.5) * cellW * 0.3;
        const jy = (rnd() - 0.5) * cellH * 0.3;
        const px = col * cellW + cellW / 2 + jx;
        const py = row * cellH + cellH / 2 + jy;
        const r = Math.min(cellW, cellH) * 0.42;
        const sides = 6 + Math.floor(rnd() * 3);
        cx.beginPath();
        for (let i = 0; i < sides; i++) {
          const ang = (i / sides) * Math.PI * 2;
          const rr = r * (0.7 + rnd() * 0.45);
          const vx = px + Math.cos(ang) * rr, vy = py + Math.sin(ang) * rr;
          if (i === 0) cx.moveTo(vx, vy); else cx.lineTo(vx, vy);
        }
        cx.closePath();
        // Flat face at a per-stone alpha so neighbours read as separate pavers.
        const faceAlpha = (embers ? 0.06 : STONE_FACE_ALPHA_MIN) + rnd() * (embers ? 0.10 : STONE_FACE_ALPHA_MAX - STONE_FACE_ALPHA_MIN);
        cx.fillStyle = `rgba(255,255,255,${faceAlpha})`;
        cx.fill();
        cx.strokeStyle = `rgba(0,0,0,${embers ? 0.30 : STONE_EDGE_ALPHA})`;
        cx.stroke();
      }
    }
    stoneCanvases[embers] = c;
    return c;
  }

  // ── Weathering ───────────────────────────────────────────────────────────
  // One more pattern tile, laid source-atop after the stones, carrying the
  // marks of a neglected street: hairline cracks with a pale lifted lip, damp
  // patches, lichen/dust blooms and dark pits where a stone has gone.
  //
  // Wear stays visible at ground level without deep black fissures. Fixed-seed
  // and world-phased through texturePhase like the stones.
  //
  // RAIL gets none of it: a railway's band is ballast, not paving, and it is
  // already dressed with ties and rails. See commitBase for how the fill is
  // held off the rail runs.
  const WEATHER_TILE_PX = 64;
  const WEATHER_CRACK_ALPHA = 0.24;   // a fine, subdued crack
  const WEATHER_LIP_ALPHA = 0.10;     // the pale lifted lip beside it
  const WEATHER_DAMP_ALPHA = 0.14;    // soft dark damp patches
  const WEATHER_LICHEN_ALPHA = 0.10;  // pale lichen / dust blooms
  const WEATHER_PIT_ALPHA = 0.22;      // a missing stone
  const WEATHER_LICHEN_N = 3, WEATHER_DAMP_N = 2, WEATHER_CRACK_N = 3, WEATHER_PIT_N = 2;

  // A soft round bloom: a radial gradient falling to zero over its bounding square.
  function weatherBlob(cx, x, y, r, rgb, alpha) {
    const g = cx.createRadialGradient(x, y, 0, x, y, r);
    if (!g || !g.addColorStop) return;
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    cx.fillStyle = g;
    cx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }

  // Paint one weathering tile into an arbitrary 2D context. Split out from the
  // canvas builder below so the headless suite can run the real drawing code
  // against a recording context (textures.js' tiles are tested the same way).
  function paintWeatherTile(cx, size) {
    const S = size || WEATHER_TILE_PX;
    const rnd = lcg(0x51ed27);
    for (let i = 0; i < WEATHER_LICHEN_N; i++)
      weatherBlob(cx, rnd() * S, rnd() * S, 5 + rnd() * 6, '255,255,255', WEATHER_LICHEN_ALPHA);
    for (let i = 0; i < WEATHER_DAMP_N; i++)
      weatherBlob(cx, rnd() * S, rnd() * S, 6 + rnd() * 7, '0,0,0', WEATHER_DAMP_ALPHA);
    // Cracks: a random walk that turns a little at every step, drawn twice —
    // the pale lip one pixel down-right of the dark crack, so the split reads
    // as an edge lifting rather than a pencil line.
    cx.lineWidth = 1;
    for (let i = 0; i < WEATHER_CRACK_N; i++) {
      let x = rnd() * S, y = rnd() * S, a = rnd() * Math.PI * 2;
      const pts = [[x, y]];
      const n = 5 + Math.floor(rnd() * 5);
      for (let k = 0; k < n; k++) {
        a += (rnd() - 0.5) * 1.4;
        const l = 3 + rnd() * 5;
        x += Math.cos(a) * l; y += Math.sin(a) * l;
        pts.push([x, y]);
      }
      cx.strokeStyle = `rgba(255,255,255,${WEATHER_LIP_ALPHA})`;
      cx.beginPath();
      for (let j = 0; j < pts.length; j++) {
        if (j) cx.lineTo(pts[j][0] + 1, pts[j][1] + 1); else cx.moveTo(pts[j][0] + 1, pts[j][1] + 1);
      }
      cx.stroke();
      cx.strokeStyle = `rgba(0,0,0,${WEATHER_CRACK_ALPHA})`;
      cx.beginPath();
      for (let j = 0; j < pts.length; j++) {
        if (j) cx.lineTo(pts[j][0], pts[j][1]); else cx.moveTo(pts[j][0], pts[j][1]);
      }
      cx.stroke();
    }
    for (let i = 0; i < WEATHER_PIT_N; i++) {
      cx.fillStyle = `rgba(0,0,0,${WEATHER_PIT_ALPHA})`;
      cx.beginPath();
      cx.ellipse(rnd() * S, rnd() * S, 3.5, 2.5, rnd() * 3, 0, Math.PI * 2);
      cx.fill();
    }
  }

  let weatherCanvas;
  function weatherTile() {
    if (weatherCanvas !== undefined) return weatherCanvas;
    weatherCanvas = null;
    if (typeof document === 'undefined') return weatherCanvas;
    const c = document.createElement('canvas');
    c.width = c.height = WEATHER_TILE_PX;
    const cx = c.getContext('2d');
    if (!cx) return weatherCanvas;
    paintWeatherTile(cx, WEATHER_TILE_PX);
    weatherCanvas = c;
    return weatherCanvas;
  }

  // ── Restored ─────────────────────────────────────────────────────────────
  // A restored stretch is drawn on its OWN canvas, laid over the dilapidated
  // one: the base pass draws every way in full and the restored pass paints
  // the rebuilt metres on top of it.
  //
  // Muted midtones keep paving beneath props in the visual hierarchy.
  // Restoration reads through tidy courses and small bevel highlights,
  // while paths retain warmer earth tones. Rail never restores.
  const RESTORED_ALPHA = 0.92;         // near-opaque: the rebuilt street is the surface
  const RESTORED_ROAD_COLOR = 0x929087;
  const RESTORED_PATH_COLOR = 0x9b8e77;
  const RESTORED_TEX_KEY = 'roadgeom_restored';
  const restoredColorFor = (tags) =>
    (PATH_CLASSES.has((tags && tags.class) || '') ? RESTORED_PATH_COLOR : RESTORED_ROAD_COLOR);

  // The clean cobble tile: brick-staggered courses of small rounded setts on a
  // recessed mortar wash. Its regularity IS the restoration. Paths get the same
  // tile with the mortar wash halved (packed earth has little mortar).
  const CLEAN_TILE_PX = 32;
  // Recessed dark joints separate the lighter faces without darkening the whole road.
  const CLEAN_MORTAR_ALPHA = 0.14;
  const CLEAN_PATH_MORTAR_MUL = 0.5;
  const CLEAN_COLS = 6, CLEAN_ROWS = 8;   // 6 setts across, 8 courses down
  const CLEAN_SETT_R = 1.6;          // corner radius
  const CLEAN_GAP_X = 1.1, CLEAN_GAP_Y = 0.9;   // mortar gaps between setts, px
  const CLEAN_TONE_MIN = 0.025, CLEAN_TONE_MAX = 0.055;  // per-stone tone
  // A small polished catch-light; Burned Row retains its original contrast.
  const CLEAN_BEVEL_ALPHA = 0.20;
  const CLEAN_BEVEL_H = 0.45;        // …over the upper 45% of the sett

  function roundRectPath(cx, x, y, w, h, r) {
    cx.beginPath();
    cx.moveTo(x + r, y);
    cx.lineTo(x + w - r, y);
    cx.quadraticCurveTo(x + w, y, x + w, y + r);
    cx.lineTo(x + w, y + h - r);
    cx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    cx.lineTo(x + r, y + h);
    cx.quadraticCurveTo(x, y + h, x, y + h - r);
    cx.lineTo(x, y + r);
    cx.quadraticCurveTo(x, y, x + r, y);
    cx.closePath();
  }

  // One sett: body, a slight per-stone tone, and a catch-light on its top edge.
  function paintSett(cx, x, y, w, h, tone, stoneColor, bevelAlpha) {
    cx.fillStyle = stoneColor || cssOf(RESTORED_ROAD_COLOR);
    roundRectPath(cx, x, y, w, h, CLEAN_SETT_R); cx.fill();
    cx.fillStyle = `rgba(255,255,255,${tone})`;
    roundRectPath(cx, x, y, w, h, CLEAN_SETT_R); cx.fill();
    cx.fillStyle = `rgba(255,255,255,${bevelAlpha})`;
    roundRectPath(cx, x + 0.5, y + 0.5, w - 1, h * CLEAN_BEVEL_H, 1); cx.fill();
  }

  function paintCleanTile(cx, size, mortarAlpha, stoneColor, pattern, accent) {
    const S = size || CLEAN_TILE_PX;
    if (pattern === 'rift') {
      cx.fillStyle = stoneColor; cx.fillRect(0, 0, S, S);
      return;
    }
    const rnd = lcg(0xc0bb1e);
    const embers = pattern === 'embers';
    const toneMin = embers ? 0.05 : CLEAN_TONE_MIN;
    const toneMax = embers ? 0.12 : CLEAN_TONE_MAX;
    const bevelAlpha = embers ? 0.24 : CLEAN_BEVEL_ALPHA;
    if (embers) mortarAlpha = 0.22;
    cx.fillStyle = `rgba(${embers ? '255,255,255' : '0,0,0'},${mortarAlpha == null ? CLEAN_MORTAR_ALPHA : mortarAlpha})`;
    cx.fillRect(0, 0, S, S);
    const sw = S / CLEAN_COLS, sh = S / CLEAN_ROWS;
    for (let row = 0; row < CLEAN_ROWS; row++) {
      const off = (row % 2) * (sw / 2);   // brick stagger
      for (let col = 0; col < CLEAN_COLS; col++) {
        const x = col * sw + off + CLEAN_GAP_X / 2, y = row * sh + CLEAN_GAP_Y / 2;
        const w = sw - CLEAN_GAP_X, h = sh - CLEAN_GAP_Y;
        const tone = toneMin + rnd() * (toneMax - toneMin);
        paintSett(cx, x, y, w, h, tone, stoneColor, bevelAlpha);
        // A staggered course's last sett runs off the right edge; draw it again
        // one tile to the LEFT so the pattern meets itself where it repeats.
        if (x + w > S) paintSett(cx, x - S, y, w, h, tone, stoneColor, bevelAlpha);
      }
    }
  }

  function paintSpots(cx, size, accent) {
    cx.fillStyle = accent || '#d7dba3';
    cx.globalAlpha = 0.22;
    for (const [x, y, r] of [[0.18, 0.21, 0.09], [0.67, 0.38, 0.13], [0.35, 0.77, 0.08], [0.88, 0.88, 0.06]]) {
      cx.beginPath(); cx.arc(x * size, y * size, r * size, 0, Math.PI * 2); cx.fill();
    }
    cx.globalAlpha = 1;
  }

  // Fractured charcoal with broad orange heat and a narrow yellow core.
  // Periodic paths meet on tile edges; runtime and preview share the painter.
  function paintEmbers(cx, size, accent) {
    const cracks = [[[0, .28], [.22, .35], [.42, .22], [.68, .34], [1, .28]],
      [[.42, .22], [.36, 0]], [[.68, .34], [.60, .65], [.36, .80], [.36, 1]],
      [[0, .76], [.19, .68], [.36, .80]], [[.60, .65], [.83, .82], [1, .76]]];
    for (const [width, ink, alpha] of [[.15, accent || '#ff6a20', .3],
      [.065, accent || '#ff6a20', .9], [.018, '#ffe7a0', 1]]) {
      cx.lineWidth = size * width; cx.strokeStyle = ink; cx.globalAlpha = alpha;
      for (const points of cracks) {
        cx.beginPath(); cx.moveTo(points[0][0] * size, points[0][1] * size);
        for (const [x, y] of points.slice(1)) cx.lineTo(x * size, y * size);
        cx.stroke();
      }
    }
    cx.globalAlpha = 1;
  }

  // Glossy overlapping pools, with small reflected highlights and bubbles.
  function paintSlime(cx, size, accent) {
    cx.save();
    for (const [x, y, r] of [[.18, .24, .19], [.43, .35, .24], [.66, .57, .20], [.84, .78, .24]]) {
      cx.fillStyle = '#44652f'; cx.globalAlpha = .45;
      cx.beginPath(); cx.arc(x * size, y * size, r * size, 0, Math.PI * 2); cx.fill();
      cx.fillStyle = accent || '#b3d77c'; cx.globalAlpha = .5;
      cx.beginPath(); cx.arc((x - r / 3) * size, (y - r / 3) * size, r * size * .36, 0, Math.PI * 2); cx.fill();
      cx.fillStyle = '#efffc9'; cx.globalAlpha = .7;
      cx.fillRect((x - r / 2) * size, (y - r / 2) * size, size * .035, size * .025);
    }
    cx.restore();
  }

  // Old mineral fractures: broken, branching scars rather than continuous
  // luminous lines. The seeded dust and isolated paths repeat without seams.
  function paintRift(cx, size, accent, restored) {
    cx.save();
    const rnd = lcg(0xa6e17);
    for (let i = 0; i < 55; i++) {
      cx.fillStyle = i % 3 ? 'rgba(196,181,171,.06)' : 'rgba(36,31,36,.09)';
      cx.fillRect(rnd() * size, rnd() * size, size * (.008 + rnd() * .025), size * .012);
    }
    if (restored) { cx.restore(); return; }
    const scars = [
      [[.09,.22],[.18,.27],[.23,.38],[.35,.43],[.41,.55]],
      [[.23,.38],[.18,.45],[.20,.52]],
      [[.57,.75],[.62,.64],[.73,.58],[.76,.45],[.89,.39]],
      [[.73,.58],[.82,.65],[.87,.64]],
    ];
    for (const [width, ink, alpha] of [[.022, '#293e3a', .45], [.012, accent, .68]]) {
      cx.strokeStyle = ink; cx.globalAlpha = alpha; cx.lineWidth = size * width;
      for (const points of scars) {
        cx.beginPath(); cx.moveTo(points[0][0] * size, points[0][1] * size);
        for (const [x, y] of points.slice(1)) cx.lineTo(x * size, y * size);
        cx.stroke();
      }
    }
    cx.restore();
  }

  function paintPattern(cx, size, pattern, accent, restored = false) {
    if (pattern === 'rift') paintRift(cx, size, accent, restored);
    if (pattern === 'slime') paintSlime(cx, size, accent);
    if (pattern === 'spots') paintSpots(cx, size, accent);
    if (pattern === 'embers') paintEmbers(cx, size, accent);
  }

  // Exact Phase 1 source families; terrain transitions and vector masks remain
  // owned by the existing overlay. No new road geometry or gameplay identities.
  const ROAD_MATERIALS = {
    suppressed:'ROAD-natural',
    lantern:'ROAD-warm', golden:'ROAD-warm', golden_path:'ROAD-warm', orchard:'ROAD-warm', promenade:'ROAD-warm',
    hedgerow:'ROAD-moss', overgrown:'ROAD-moss', greenway:'ROAD-moss', thorny:'ROAD-moss', grassy_lane:'ROAD-moss', old_growth_path:'ROAD-moss',
    toadstool:'ROAD-mauve', spider_path:'ROAD-mauve', confusion_path:'ROAD-mauve', haunted_forest_path:'ROAD-mauve',
    burned:'ROAD-charcoal', fire_path:'ROAD-charcoal',
    slime_trail:'ROAD-marsh', poison_path:'ROAD-marsh', paralysis_path:'ROAD-marsh',
  };
  function roadMaterialFor(variant, restored) {
    return ROAD_MATERIALS[variant] || 'ROAD-natural';
  }
  // Approved sparse study: stable stone positions, open ground, denser repairs.
  // The study's 16×16 layout is drawn at two-thirds scale (8px grid, 128px
  // repeat): full-size stones read too large against 7m cells.
  const SPARSE_SCALE = 2 / 3;
  // Repaired stones grow about their unchanged centres so the restored band
  // reads denser, with narrower joints; every slot is filled. Formal setts
  // only deepen, since their courses already sit 1px apart across.
  const REPAIRED_STONE_GROWTH = 1.15, REPAIRED_FORMAL_H = 7;
  function sparseRoadTile(source, restored, formal = false) {
    const S = SPARSE_SCALE, size = 192 * S, spacing = 12 * S;
    const tile = document.createElement('canvas');
    tile.width = tile.height = size;
    const cx = tile.getContext('2d');
    cx.imageSmoothingEnabled = false;
    const pattern = cx.createPattern(source, 'repeat');
    let seed = 2791;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let row = 0; row < 16; row++) for (let col = 0; col < 16; col++) {
      // Consume the same random values before deciding whether a stone exists:
      // restoration adds missing stones without moving the surviving ones.
      const keep = rand();
      const jitterX = (rand() - .5) * 3 * S, jitterY = (rand() - .5) * 3 * S;
      const randomW = (6 + rand() * 3) * S, randomH = (5 + rand() * 3) * S;
      const randomCut = (1 + rand()) * S, bright = rand();
      // Formal lanes use equal setts in straight staggered courses. Repair
      // fills missing stones without shifting their shared world-space grid.
      const x = col * spacing + (row % 2) * spacing / 2 + (formal ? 0 : jitterX);
      const y = row * spacing + (formal ? 0 : jitterY);
      const grow = restored ? REPAIRED_STONE_GROWTH : 1;
      const w = formal ? 7 : randomW * grow;
      const h = formal ? (restored ? REPAIRED_FORMAL_H : 6) : randomH * grow;
      const cut = formal ? .5 : randomCut;
      if (keep > (formal ? (restored ? 1 : .40) : (restored ? 1 : .32))) continue;
      const points = [
        [-w/2+cut,-h/2], [w/2-1,-h/2], [w/2,-h/2+cut], [w/2,h/2-1],
        [w/2-cut,h/2], [-w/2+1,h/2], [-w/2,h/2-cut], [-w/2,-h/2+1],
      ];
      // Wrap footprints (including their shadow) across the repeat boundary.
      for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
        const px = Math.round(x + ox), py = Math.round(y + oy);
        if (px + w < 0 || py + h < 0 || px - w > size || py - h > size) continue;
        const path = () => {
          cx.beginPath();
          points.forEach(([a, b], i) => {
            if (i) cx.lineTo(px + Math.round(a), py + Math.round(b));
            else cx.moveTo(px + Math.round(a), py + Math.round(b));
          });
          cx.closePath();
        };
        cx.save();
        cx.translate(0, 1); path();
        cx.fillStyle = formal ? 'rgba(23,27,22,.16)' : 'rgba(23,27,22,.35)'; cx.fill();
        cx.restore();
        cx.save(); path(); cx.clip();
        cx.fillStyle = pattern; cx.fillRect(px - 6, py - 6, 12, 12);
        cx.fillStyle = formal
          ? (bright > .5 ? 'rgba(222,216,190,.06)' : 'rgba(35,32,29,.04)')
          : (bright > .5 ? 'rgba(222,216,190,.13)' : 'rgba(35,32,29,.10)');
        cx.fillRect(px - 6, py - 6, 12, 12);
        cx.restore();
        cx.beginPath();
        cx.moveTo(px + Math.round(points[0][0]), py + Math.round(points[0][1]));
        cx.lineTo(px + Math.round(points[1][0]), py + Math.round(points[1][1]));
        cx.strokeStyle = formal ? 'rgba(227,223,200,.18)' : 'rgba(227,223,200,.28)'; cx.lineWidth = 1; cx.stroke();
      }
    }
    return tile;
  }

  const selectedRoadCanvases = {};
  function baseRoadTile(variant, restored) {
    if (typeof drawSelectedMaterial !== 'function'
        || typeof document === 'undefined') return null;
    const id = roadMaterialFor(variant, restored);
    const key = id + ':' + !!restored + (variant === 'suppressed' ? ':rift' : '')
      + (variant === 'burned' ? ':solid' : variant === 'hedgerow' ? ':formal' : ':sparse');
    if (selectedRoadCanvases[key]) return selectedRoadCanvases[key];
    const tile = document.createElement('canvas'); tile.width = tile.height = STONE_TILE_PX;
    const cx = tile.getContext('2d');
    if (!cx) return null;
    // Prepare the stone-face texture before cutting the sparse footprints.
    const source = document.createElement('canvas'); source.width = source.height = 16;
    const sx = source.getContext('2d');
    if (!sx) return null;
    if (id === 'ROAD-warm') {
      // Orchard Lane and its shared family use quiet, solid sandstone faces.
      sx.fillStyle = '#aa9271'; sx.fillRect(0, 0, 16, 16);
    } else if (!drawSelectedMaterial(sx,16,id)) return null;
    cx.imageSmoothingEnabled = false;
    for(let y=0;y<STONE_TILE_PX;y+=16)for(let x=0;x<STONE_TILE_PX;x+=16)cx.drawImage(source,x,y);
    if (variant === 'suppressed') {
      cx.fillStyle = 'rgba(69,115,108,.24)'; cx.fillRect(0, 0, STONE_TILE_PX, STONE_TILE_PX);
    }
    if (!restored) {
      cx.fillStyle = 'rgba(31,29,26,.10)'; cx.fillRect(0, 0, STONE_TILE_PX, STONE_TILE_PX);
    }
    // Burned Row is a damaging surface: retain its existing ember warning
    // over the RA material, once per cached tile, in both restoration states.
    if (id === 'ROAD-charcoal') paintEmbers(cx, STONE_TILE_PX, '#ff6a20');
    return (selectedRoadCanvases[key] = variant === 'burned' ? tile : sparseRoadTile(tile, restored, variant === 'hedgerow'));
  }

  // Approved theme colours; weathering retains 35% saturation.
  const ROAD_THEME_COLORS = {
    "plain": "#899397",
    "suppressed": "#647f79",
    "hedgerow": "#a29b82",
    "overgrown": "#7c8265",
    "orchard": "#b29a76",
    "pilgrim": "#b1ad96",
    "lantern": "#ad8862",
    "burned": "#493a35",
    "barricade": "#94856c",
    "toadstool": "#a27d70",
    "promenade": "#bdb39b",
    "greenway": "#8b947a",
    "parkpath": "#a49b83",
    "golden": "#b99d59",
    "snare": "#8c8274",
    "thorny": "#a08d65",
    "goblin_gang": "#8c7762",
    "golden_path": "#b99d59",
    "slime_trail": "#7e9270",
    "spider_path": "#8c8793",
    "poison_path": "#9ba268",
    "fire_path": "#9b705c",
    "paralysis_path": "#b3a16a",
    "confusion_path": "#99829b",
    "berry": "#968788",
    "berry_trail": "#968788",
    "pottery": "#b08a73",
    "trade": "#a39178",
    "rocky_path": "#9b9b91",
    "grassy_lane": "#92a087",
    "old_growth_path": "#777c68",
    "haunted_forest_path": "#5a5766",
    "way_of_variety": "#a89d86",
    "causeway": "#8c9c96"
};
  // Mixed-stone themes: each cobble of the sparse layout takes one of these
  // approved theme colours (its primary colour above still tints the joints).
  const ROAD_THEME_MIXES = {
    // Main clay colours sampled from the two shipping clay_pot frames.
    pottery: ['#bf6f4a', '#c29c67'],
    way_of_variety: ['rocky_path', 'pottery', 'grassy_lane', 'toadstool', 'haunted_forest_path', 'golden', 'berry']
      .map(id => ROAD_THEME_COLORS[id]),
  };
  function primaryColor(variant) {
    const color = ROAD_THEME_COLORS[variant];
    return color ? parseInt(color.slice(1), 16) : null;
  }
  function stoneLuminance(data) {
    let count=0,total=0,squared=0;
    for(let i=0;i<data.length;i+=4) {
      // Ignore transparent joints and partial-alpha edge shadows.
      if(data[i+3]!==255)continue;
      const light=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
      count++;total+=light;squared+=light*light;
    }
    const mean=total/count;
    return {mean,spread:Math.sqrt(Math.max(0,squared/count-mean*mean))};
  }
  function themeColor(id,restored,color=ROAD_THEME_COLORS[id] || ROAD_THEME_COLORS.plain) {
    const rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
    if(id==='burned'||id==='pottery')return rgb;
    const light=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
    return rgb.map(channel=>light+(channel-light)*(restored ? 1.15 : .70));
  }
  // Street-name label ink, read off the surface the word is printed on (a
  // variant id, or 'surface:md' / 'surface:lg'): engraved lettering, not a
  // sticker. The halo is that stone's own weathered tone, so the word's
  // outline melts into the paving; the glyphs are the stone cut deeper (toward
  // black, or toward white on a dark surface such as Burned Row or the
  // highway); the lip is a lighter tone one pixel below, light catching the
  // lower edge of each groove.
  const LABEL_INK_DEPTH = 0.62, LABEL_LIP_LIFT = 0.3, LABEL_DARK_LIGHT = 72;
  const labelInks = {};
  function labelInk(key) {
    if (labelInks[key]) return labelInks[key];
    const family = String(key || '').startsWith('surface:') ? key.slice(8) : null;
    const meanColor = family && global.RoadSurfaces?.MEAN_COLOR?.[family];
    const variant = Object.prototype.hasOwnProperty.call(ROAD_THEME_COLORS, key) ? key : 'plain';
    const stone = meanColor ? [1, 3, 5].map(i => parseInt(meanColor.slice(i, i + 2), 16)) : themeColor(variant, false);
    const light = .2126 * stone[0] + .7152 * stone[1] + .0722 * stone[2];
    const toward = (rgb, target, t) => rgb.map(c => c + (target - c) * t);
    const css = rgb => '#' + rgb.map(c => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('');
    const dark = light < LABEL_DARK_LIGHT;
    return (labelInks[key] = {
      fill: css(toward(stone, dark ? 255 : 0, LABEL_INK_DEPTH)),
      halo: css(stone),
      lip: css(toward(stone, dark ? 0 : 255, LABEL_LIP_LIFT)),
    });
  }
  // A base tile's pixels and stone luminance, keyed by its canvas. Emptied
  // with the tiles themselves (prepareMaterials).
  let basePixelCache = new Map();
  function basePixels(base) {
    let read = basePixelCache.get(base);
    if (!read) {
      const data = base.getContext('2d').getImageData(0, 0, base.width, base.height).data;
      basePixelCache.set(base, read = { data, luminance: stoneLuminance(data) });
    }
    return read;
  }
  function recolorRoadTile(variant,restored) {
    const base=baseRoadTile(variant,restored);
    if(variant==='burned')return base;
    if (!base) return null;
    const c=document.createElement('canvas');c.width=base.width;c.height=base.height;
    const g=c.getContext('2d');
    // Most themes share one base tile, and every theme matches the same
    // Promenade reference: read each base canvas back once per bake
    // (basePixels), not once per theme.
    const read=basePixels(base),reference=baseRoadTile('promenade',restored);
    const pixels=g.createImageData(c.width,c.height),data=pixels.data;
    data.set(read.data);
    const source=read.luminance,contrast=basePixels(reference).luminance;
    const target=themeColor(variant,restored);
    // A mixed theme picks each stone's colour off its sparse-layout slot
    // (the nearest stone centre, sparseRoadTile's 16-row staggered grid).
    const mix=ROAD_THEME_MIXES[variant]?.map(color=>themeColor(variant,restored,color));
    const spacing=12*SPARSE_SCALE;
    const stoneTarget=i=>{
      const px=(i>>2)%c.width, py=Math.floor((i>>2)/c.width);
      const row=Math.round(py/spacing), col=Math.round((px-(row%2)*spacing/2)/spacing);
      const slot=((row%16+16)%16)*16+((col%16+16)%16);
      return mix[(Math.imul(slot+1,2654435761)>>>0)%mix.length];
    };
    // Keep the existing light/dark stone distribution and texture. Match its
    // tonal spread to the approved applied Promenade, rather than flattening
    // both stone tones with a translucent solid-colour wash.
    const scale=(source.spread>0?contrast.spread/source.spread:1) * (variant === 'hedgerow' ? .45 : 1);
    for(let i=0;i<data.length;i+=4) {
      if(!data[i+3])continue;
      const light=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
      const delta=(light-source.mean)*scale+(restored?8:0), stone=mix?stoneTarget(i):target;
      for(let channel=0;channel<3;channel++)data[i+channel]=Math.max(0,Math.min(255,stone[channel]+delta));
    }
    // Bake the variant tint once into the base surface. Compensate for the
    // road image's overall alpha so empty joints show the faint shared tint on the map.
    // Restored tiles carry no tint: the base band is erased beneath repairs,
    // so their joints show bare ground.
    // MD/LG rift roads retain their solid bed in both restoration states.
    g.putImageData(pixels,0,0);
    if (variant === 'suppressed' || !restored) {
      g.save();
      g.globalCompositeOperation = 'destination-over';
      g.globalAlpha = variant === 'suppressed' ? 1 : VARIANT_SHADE_ALPHA / ALPHA;
      g.fillStyle = variant === 'suppressed'
        ? global.StreetVariants?.pavementFor(variant)?.weathered || ROAD_THEME_COLORS.suppressed
        : ROAD_THEME_COLORS[variant];
      g.fillRect(0,0,c.width,c.height);
      g.restore();
    }
    return c;
  }
  const themedRoadCanvases = {};
  function selectedRoadTile(variant, restored) {
    variant = Object.prototype.hasOwnProperty.call(ROAD_THEME_COLORS, variant) ? variant : 'plain';
    const key = (variant || 'plain') + ':' + !!restored;
    if (themedRoadCanvases[key]) return themedRoadCanvases[key];
    const tile = recolorRoadTile(variant || 'plain', restored);
    // Assets can become ready after the first request; never cache a miss.
    if (tile) themedRoadCanvases[key] = tile;
    return tile;
  }

  // Bake all palettes when the source atlas is installed, before any cell
  // rebuild. New themes must not trigger pixel reads while walking.
  function prepareMaterials() {
    for (const key of Object.keys(selectedRoadCanvases)) delete selectedRoadCanvases[key];
    for (const key of Object.keys(themedRoadCanvases)) delete themedRoadCanvases[key];
    basePixelCache = new Map();
    for (const variant of Object.keys(ROAD_THEME_COLORS)) {
      selectedRoadTile(variant, false);
      selectedRoadTile(variant, true);
    }
    // The readbacks served this bake; a theme asked for later reads its own.
    basePixelCache = new Map();
  }

  // Shared preview swatch uses the same authored tiles and palette as the game.
  function paintPavementTile(cx, size, isPath, restored, variant) {
    const palette = global.StreetVariants?.pavementFor(variant);
    const color = palette?.[restored ? 'restored' : 'weathered']
      || cssOf(restored ? (isPath ? RESTORED_PATH_COLOR : RESTORED_ROAD_COLOR) : (isPath ? PATH_COLOR : ROAD_COLOR));
    const selected = selectedRoadTile(variant, restored);
    if (selected) {
      cx.imageSmoothingEnabled = false;
      cx.fillStyle = cx.createPattern(selected, 'repeat'); cx.fillRect(0, 0, size, size);
      if (palette?.pattern === 'rift') paintRift(cx, size, palette.accent, restored);
      return;
    }
    cx.fillStyle = color; cx.fillRect(0, 0, size, size);
    if (restored) paintCleanTile(cx, size, CLEAN_MORTAR_ALPHA * (isPath ? CLEAN_PATH_MORTAR_MUL : 1), color, palette?.pattern);
    else if (palette?.pattern !== 'rift') { const tile = stoneTile(palette?.pattern === 'embers'); if (tile) cx.drawImage(tile, 0, 0, size, size); }
    paintPattern(cx, size, palette?.pattern, palette?.accent, restored);
  }

  const cleanCanvas = {};
  function cleanTile(isPath, stoneColor, pattern, accent) {
    stoneColor ||= cssOf(isPath ? RESTORED_PATH_COLOR : RESTORED_ROAD_COLOR);
    const k = `${isPath ? 'path' : 'road'}:${stoneColor || '#000'}:${pattern || ''}:${accent || ''}`;
    if (cleanCanvas[k] !== undefined) return cleanCanvas[k];
    cleanCanvas[k] = null;
    if (typeof document === 'undefined') return cleanCanvas[k];
    const c = document.createElement('canvas');
    c.width = c.height = CLEAN_TILE_PX;
    const cx = c.getContext('2d');
    if (!cx) return cleanCanvas[k];
    paintCleanTile(cx, CLEAN_TILE_PX, CLEAN_MORTAR_ALPHA * (isPath ? CLEAN_PATH_MORTAR_MUL : 1), stoneColor, pattern);
    paintPattern(cx, CLEAN_TILE_PX, pattern, accent, true);
    cleanCanvas[k] = c;
    return cleanCanvas[k];
  }

  // Lamp spacing and other-road clearance remain independent of sprite art.
  // Their feet sit on the road boundary and never reserve a ground cell.
  const LAMP_DRAW_CELLS = 2.4;
  const LAMP_FOOT_R_CELLS = LAMP_DRAW_CELLS * 0.085;
  const LAMP_DARK_CELLS = { road: 0.64, path: 0.584 };
  const LAMP_SITE_R_CELLS = Math.max(LAMP_FOOT_R_CELLS,
    LAMP_DARK_CELLS.road / 2, LAMP_DARK_CELLS.path / 2);
  // Screen-space light anchors preserve the existing emission position while
  // the native sprites keep their own contact seating and restoration state.
  const LAMP_LIGHT_RISE_CELLS = 0.6;
  const LAMP_LIGHT_OFFSET_CELLS = 0.45;

  // Index expanded segment bounds in two-cell buckets. Long diagonals are
  // split into bucket-sized pieces, avoiding their much larger bounding box.
  // A lamp queries one bucket rather than scanning every road in the tile.
  function lampRoadIndex(entry, binM, footRM) {
    const bins = new Map();
    for (const layer of entry.layers) {
      if (layer.name !== 'transportation') continue;
      const scale = entry.tileEdgeM / (layer.extent || 4096);
      for (const feature of layer.features) {
        if (feature.type !== 2 || WorldGen.isLotLane(feature.tags)
            || WorldGen.classifyLine('transportation', feature.tags || {}) == null) continue;
        const width = WorldGen.roadOverlayWidthM(feature.tags || {});
        if (!(width > 0)) continue;
        for (const [li, line] of (feature.geom || []).entries()) {
          const key = Streets.lineKey(feature, li);
          for (let i = 1; i < line.length; i++) {
            const a = { x: line[i - 1].x * scale, y: line[i - 1].y * scale };
            const b = { x: line[i].x * scale, y: line[i].y * scale };
            const segment = { a, b, key, width };
            const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.x-a.x), Math.abs(b.y-a.y)) / binM));
            const pad = width / 2 + footRM + 0.5;
            for (let j = 0; j < steps; j++) {
              const x0 = a.x + (b.x-a.x) * j / steps, x1 = a.x + (b.x-a.x) * (j+1) / steps;
              const y0 = a.y + (b.y-a.y) * j / steps, y1 = a.y + (b.y-a.y) * (j+1) / steps;
              for (let y = Math.floor((Math.min(y0,y1)-pad)/binM); y <= Math.floor((Math.max(y0,y1)+pad)/binM); y++) {
                for (let x = Math.floor((Math.min(x0,x1)-pad)/binM); x <= Math.floor((Math.max(x0,x1)+pad)/binM); x++) {
                  const bucket = `${x},${y}`;
                  if (!bins.has(bucket)) bins.set(bucket, new Set());
                  bins.get(bucket).add(segment);
                }
              }
            }
          }
        }
      }
    }
    return bins;
  }

  function lampSegmentDistance(x, y, a, b) {
    const dx = b.x-a.x, dy = b.y-a.y, len2 = dx*dx+dy*dy;
    const t = len2 ? Math.max(0, Math.min(1, ((x-a.x)*dx+(y-a.y)*dy)/len2)) : 0;
    return Math.hypot(x-a.x-t*dx, y-a.y-t*dy);
  }

  function thinLampSites(candidates, entry, ox, oy, cellM, footRM) {
    if (!candidates.length) return [];
    const binM = cellM * 2, roads = lampRoadIndex(entry, binM, footRM);
    const accepted = new Map(), kept = new Set();
    // A wider road owns a crowded lamp cluster; identity makes ties independent
    // of source feature order. Existing IDs, visits and metre credit stay intact.
    const priority = [...candidates].sort((a,b) => b.width-a.width || a.lamp.id.localeCompare(b.lamp.id));
    for (const candidate of priority) {
      const { lamp, width, centre } = candidate, x = lamp.x-ox, y = lamp.y-oy;
      const nearby = roads.get(`${Math.floor(x/binM)},${Math.floor(y/binM)}`) || [];
      let blocked = false;
      for (const segment of nearby) {
        if (segment.key === lamp.lineKey) continue;
        // Split but collinear ways are a continuous road, not a nearby road.
        // Ignore the equal-width continuation even though its band is tangent
        // to this lamp's foot; the clearance must not erase ordinary seams.
        const dx = segment.b.x-segment.a.x, dy = segment.b.y-segment.a.y;
        const len = Math.hypot(dx,dy);
        const parallel = len > 0 && Math.abs(dx*(x-centre.x)+dy*(y-centre.y)) / len < 0.01;
        if (Math.abs(segment.width-width) < 0.01 && parallel
            && lampSegmentDistance(centre.x, centre.y, segment.a, segment.b) < 0.01) continue;
        if (lampSegmentDistance(x,y,segment.a,segment.b) < segment.width/2+footRM+0.5) { blocked = true; break; }
      }
      if (blocked) continue;
      const ix = Math.floor(x/cellM), iy = Math.floor(y/cellM);
      for (let by = iy-1; by <= iy+1 && !blocked; by++) for (let bx = ix-1; bx <= ix+1; bx++) {
        for (const other of accepted.get(`${bx},${by}`) || []) {
          if (other.lineKey !== lamp.lineKey && Math.hypot(other.x-lamp.x,other.y-lamp.y) < cellM) { blocked = true; break; }
        }
      }
      if (blocked) continue;
      const bucket = `${ix},${iy}`;
      if (!accepted.has(bucket)) accepted.set(bucket, []);
      accepted.get(bucket).push(lamp); kept.add(lamp);
    }
    return candidates.filter(candidate => kept.has(candidate.lamp)).map(candidate => candidate.lamp);
  }

  // Pure geometry shared by generation, preview and live lamps. Includes
  // every future lamp site regardless of player restoration or brightness.
  function lampSitesForTile(tx, ty, entry) {
    const out = [];
    const tileEdgeM = entry.tileEdgeM;
    if (typeof Streets === 'undefined' || !entry.layers || !(tileEdgeM > 0)) return out;
    const ox = tx * tileEdgeM, oy = ty * tileEdgeM;
    const tileKey = WorldGen.tileKey(tx, ty);
    // The stone's radius in metres, in this tile's own basis.
    const cellM = (entry.cellsPerEdge > 0) ? tileEdgeM / entry.cellsPerEdge : WorldGen.CELL_M;
    const footRM = LAMP_SITE_R_CELLS * cellM;
    // LANTERN ROW (src/street_variants.js) is this lane, denser: a line whose
    // street rolled 'lantern' stands its lamps at StreetVariants.lampSpacingFor.
    // The index keys lines by (feature, line) position in this same layer.
    // THE GLOW is StreetVariants.lampGlowFor(rec), else UI_LAMP_GLOW; resolved
    // ONCE per lamp onto `glow`, which the lighting emitter
    // and the light (Lighting.collectLamps) read.
    const lineRecs = new Map();
    const hasVariants = typeof StreetVariants !== 'undefined';
    const streetIndex = hasVariants && StreetVariants.indexFor(entry);
    if (streetIndex) {
      for (const rec of streetIndex.lines) lineRecs.set(`${rec.fi}:${rec.li}`, rec);
    }
    for (const layer of entry.layers) {
      if (layer.name !== 'transportation') continue;
      const extent = layer.extent || 4096;
      const mvtToM = tileEdgeM / extent;
      for (let fi = 0; fi < layer.features.length; fi++) {
        const f = layer.features[fi];
        if (f.type !== 2 || !f.geom) continue;          // lines only
        const cls = (f.tags && f.tags.class) || '';
        if (cls === 'rail' || cls === 'transit') continue;
        if (WorldGen.isParkingAisle(f.tags)) continue;
        const tier = WorldGen.classifyLine ? WorldGen.classifyLine('transportation', f.tags || {}) : null;
        // Suppressed roads carry sparse rift posts, including their broken feet.
        const suppressed = tier === WorldGen.T.ROAD_MD || tier === WorldGen.T.ROAD_LG;
        if (!suppressed && tier !== WorldGen.T.PATH && tier !== WorldGen.T.ROAD) continue;
        // The post sits on the exact vector boundary, independent of the grid.
        const offM = Streets.lampOffsetM(WorldGen.roadOverlayWidthM(f.tags || {}));
        for (let i = 0; i < f.geom.length; i++) {
          const line = f.geom[i];
          if (!line || line.length < 2) continue;
          const rec = lineRecs.get(`${fi}:${i}`) || null;
          // How this line lays its lamps (Streets.lampLayFor): Lantern Row's
          // spacing, else a WALKING PATH's, else the street's. `spacingM` rides
          // on every lamp as the gap it was laid at (length / count), the
          // metres a living-lamp visit pays (Streets.lampCredit).
          const baseLay = Streets.lampLayFor(f.tags || {},
            (rec && rec.variant === 'lantern') ? StreetVariants.lampSpacingFor('lantern') : 0);
          const spans = Streets.tileSpans(line, mvtToM, extent);
          if (!spans.length) continue;
          const lineKey = Streets.lineKey(f, i);
          const path = Streets.isWalkingPath(f.tags || {});
          const styles = hasVariants ? StreetVariants.lineStyles(entry, f, fi, i, mvtToM)
            : [{ a: 0, b: Streets.lineLengthM(line, mvtToM), variant: null }];
          for (const style of styles) {
            const lay = { ...baseLay, spacingM: suppressed
              ? Streets.lampLayFor(f.tags || {}).spacingM * (hasVariants ? StreetVariants.SUPPRESSED_STYLE.lampSpacingMul : 2)
              : hasVariants ? StreetVariants.lampSpacingFor(style.variant, Streets.lampLayFor(f.tags || {}).spacingM)
              : baseLay.spacingM };
            const part = Streets.subLineM(line, mvtToM, style.a, style.b);
            const at = Streets.lampsAlong(part, 1, lay.spacingM, lay.minLenM);
            if (!at.length) continue;
            const spacingM = (style.b - style.a) / at.length;
            const creditM = Streets.lampCreditM(spacingM, path);
            const glow = (hasVariants && StreetVariants.lampGlowFor({ variant: style.variant, size: suppressed ? 'major' : style.size, tags: rec?.tags || f.tags })) || UI_LAMP_GLOW;
            for (const offset of at) {
              const sM = style.a + offset;
              if (!Streets.covers(spans, sM)) continue;
              const q = Streets.pointAtM(line, mvtToM, sM, offM);
              if (!q) continue;
              const zoneGlow = !suppressed && typeof ZoneVariants !== 'undefined'
                ? ZoneVariants.lampGlowAt(entry, Math.floor(q.x / cellM), Math.floor(q.y / cellM)) : null;
              const lamp = { tileKey, lineKey, tier, suppressed,
                _streetArt: !suppressed && typeof StreetLights !== 'undefined' ? StreetLights.forVariant(style.variant) : null,
                glow: zoneGlow || glow, s: sM, x: ox + q.x, y: oy + q.y, spacingM, path, creditM,
                         id:`lamp_${tileKey}|${lineKey}@${Math.round(sM)}` };
              out.push({ lamp, width: WorldGen.roadOverlayWidthM(f.tags || {}),
                centre: Streets.pointAtM(line, mvtToM, sM, 0) });
            }
          }
        }
      }
    }
    return thinLampSites(out, entry, ox, oy, cellM, footRM);
  }

  // The kerb: a hairline pale line along the outer edge of a restored band.
  // Painted by re-stroking the run pale at full width and
  // covering all but the outer pixel back up (see commitRestored).
  const KERB_ALPHA = 0.12;
  const KERB_INSET_PX = 2;

  // ── The patch is SOFT ────────────────────────────────────────────────────
  // A rebuilt stretch is a REPAIR, not a decal: its silhouette is feathered so
  // the new surface fades out where the player's dwell stopped.
  //
  // The blur is applied to the patch's ALPHA ONLY: a mask of the same strokes,
  // blurred, composited `destination-in` over the finished layer (blurring the
  // drawn layer would smear the clean setts into grey mush).
  //
  // AT FULL WIDTH, and the radius is a FRACTION of the band. A Gaussian leaves
  // its half-maximum on the original edge, so the patch stays exactly as wide
  // as the band it repairs. A fixed radius would eat a narrow way alive (a
  // footpath is a third the width of a street and would never reach full
  // alpha), so each band width is blurred by its own radius, capped at
  // RESTORED_BLUR_PX.
  //
  // Canvas2D `filter` is the only gradient primitive available. Where it is
  // missing the hard edge ships — never a stack of alpha strokes, which
  // composite with THEMSELVES where a path doubles back.
  //
  // Measured: at these numbers a footway (~9px at 7 m cells) fades over 4px
  // and keeps 93% alpha down its spine, a street (~23px) fades over 9px. Past
  // a third the narrow ways stop reaching full alpha.
  const RESTORED_BLUR_PX = 5;          // the widest feather any band gets
  const RESTORED_BLUR_FRAC = 0.32;     // …and never more than this much of its own width

  const blurForWidth = (w) => Math.min(RESTORED_BLUR_PX, Math.max(0, w) * RESTORED_BLUR_FRAC);

  function supportsFilter(ctx) {
    if (!ctx || typeof ctx.filter !== 'string') return false;
    try {
      ctx.filter = 'blur(1px)';
      const ok = ctx.filter !== 'none';
      ctx.filter = 'none';
      return ok;
    } catch (e) { return false; }
  }

  // Feather `layer`'s alpha out across the edge of its own outline. One pass
  // per band WIDTH, since the radius is derived from it. No-op (hard edge
  // kept) where the platform can't blur.
  function softenEdge(layer, size, ops, scratchPool, maskSlot = 1) {
    const mask = scratchLayer(size, scratchPool, maskSlot);
    if (!mask || !ops.length || !supportsFilter(mask.ctx)) return;
    const byWidth = new Map();
    for (const op of ops) {
      if (!byWidth.has(op.w)) byWidth.set(op.w, []);
      byWidth.get(op.w).push(op);
    }
    for (const [w, group] of byWidth) {
      mask.ctx.filter = `blur(${blurForWidth(w).toFixed(2)}px)`;
      strokeOps(mask.ctx, group, 0, '#000');
    }
    mask.ctx.filter = 'none';
    layer.ctx.save();
    layer.ctx.globalCompositeOperation = 'destination-in';
    layer.ctx.drawImage(mask.canvas, 0, 0);
    layer.ctx.restore();
  }

  // ── Stroke target ────────────────────────────────────────────────────────
  // The overlay strokes into a Graphics-SHAPED object: clear / lineStyle /
  // beginPath / moveTo / lineTo / strokePath, plus an optional commit() once
  // the pass is done. In the game that's the canvas-2D adapter below; the
  // headless tests inject their own recording stub as scene.roadGeomGfx.
  //
  // Why canvas 2D rather than a Phaser Graphics:
  //   • ROUND CAPS + JOINS: Phaser's Graphics has no lineCap/lineJoin control.
  //   • NO DOUBLED JOINTS: a translucent stroke composites with ITSELF where a
  //     path doubles back, stacking into a dark blot. Here the whole network is
  //     drawn OPAQUE into an offscreen canvas and the image is shown at ALPHA.
  // The texture covers the viewport plus PAD on each side (the culler's pad),
  // and the container scrolls it for the sub-cell offset. TWO canvases live in
  // scene.roadGeomContainer: the dilapidated base and the restored pass over
  // it; they share the recording front-end below and differ only in commit().
  const TEX_KEY = 'roadgeom_overlay';
  const STAGE_TEX_KEY = 'roadgeom_overlay_stage';
  const STAGE_RESTORED_TEX_KEY = 'roadgeom_restored_stage';
  // A 2 ms work budget leaves ~6 ms of a 120 Hz frame for the ordinary
  // update, Phaser's render and the eventual hidden-texture upload. One canvas
  // operation can finish just after the deadline, so the extra millisecond of
  // headroom keeps measured slices below 4 ms instead of merely aiming at it.
  const ROAD_REBUILD_SLICE_MS = 2;

  // A scratch canvas the size of a pass's texture, for patterns that must land
  // on SOME of the network: a pattern fill is a whole-canvas operation, so the
  // strokes to mask against are replayed here, the pattern composited against
  // them, and the layer drawn back onto the real canvas.
  //
  // A rebuild used to allocate one full-size canvas for every pavement theme,
  // another for weather and another for each feather mask. Keep two slots on
  // the pass instead: one layer and one nested mask. Reset every mutable 2D
  // state because a slot can follow any of those jobs on the next rebuild.
  const activeDecorClips = new WeakSet();
  function releaseDecorClip(ctx) {
    if (!activeDecorClips.has(ctx)) return;
    ctx.restore();
    activeDecorClips.delete(ctx);
  }
  function scratchLayer(size, pool, slot = 0) {
    if (typeof document === 'undefined') return null;
    let layer = pool && pool[slot];
    const reused = !!layer;
    if (!layer) {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const cx = c.getContext('2d');
      if (!cx) return null;
      layer = { canvas: c, ctx: cx };
      if (pool) pool[slot] = layer;
    } else if (layer.canvas.width !== size || layer.canvas.height !== size) {
      layer.canvas.width = layer.canvas.height = size;
    }
    const cx = layer.ctx;
    // A superseded time-sliced job can be abandoned at a detail yield.
    // setTransform/clearRect do not remove its saved clip; release it first.
    releaseDecorClip(cx);
    if (cx.setTransform) cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
    if (reused && typeof cx.filter === 'string') cx.filter = 'none';
    if (cx.clearRect) cx.clearRect(0, 0, size, size);
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    return layer;
  }

  // One replay of a recorded op list. `delta` widens (fringe) or narrows
  // (repair / kerb) every path; the floor keeps a hairline way from vanishing
  // outright. `css` overrides the recorded colour (the kerb's pale pass).
  function* strokeOpsSteps(ctx, ops, delta, css) {
    for (const op of ops) { strokeOp(ctx, op, delta, css); yield; }
    ctx.lineCap = 'round';
  }
  // Punch ops out of a canvas. Each stroke saves and restores its own
  // composite, so a superseded time-sliced job abandoned between yields
  // never leaves its canvas erasing: a stuck 'destination-out' turned every
  // later layer drawn onto that back-buffer into an eraser, and the roads
  // vanished on alternate walking swaps.
  function* eraseOpsSteps(ctx, ops) {
    for (const op of ops) {
      ctx.save(); ctx.globalCompositeOperation = 'destination-out';
      strokeOp(ctx, op, 0, '#000'); ctx.restore(); yield;
    }
  }
  function strokeOp(ctx, op, delta, css) {
    ctx.lineCap = op.cap || 'round';
    ctx.lineWidth = Math.max(1, op.w + delta);
    ctx.strokeStyle = css || cssOf(op.c);
    ctx.beginPath();
    ctx.moveTo(op.pts[0], op.pts[1]);
    for (let i = 2; i < op.pts.length; i += 2) ctx.lineTo(op.pts[i], op.pts[i + 1]);
    ctx.stroke();
    // A theme cut can be flat at one end while a true source/repair end
    // stays round. Canvas has one lineCap, so add only the retained caps.
    if (op.cap === 'butt') {
      ctx.fillStyle = ctx.strokeStyle;
      for (const at of [op.startRound ? 0 : -1, op.endRound ? op.pts.length - 2 : -1]) {
        if (at < 0) continue;
        ctx.beginPath(); ctx.arc(op.pts[at], op.pts[at + 1], ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  function drainSteps(it) { for (let n = it.next(); !n.done; n = it.next()) {} }
  function strokeOps(ctx, ops, delta, css) { drainSteps(strokeOpsSteps(ctx, ops, delta, css)); }

  // World-phased pattern fill (shared by stones, edge noise, weathering and
  // setts): translating by the phase pins the tile to the world, and the fill
  // runs a tile wider on every side to cover what the shift pushes off. The
  // phase is kept UNWRAPPED on the pass and wrapped per tile here — tiles
  // differ in size (32 and 64), and a phase wrapped to the wrong one would
  // jump the pattern whenever the camera crossed a cell.
  function patternFill(ctx, pass, pattern, composite, tilePx) {
    const wrap = (v) => ((v % tilePx) + tilePx) % tilePx;
    ctx.save();
    ctx.globalCompositeOperation = composite;
    ctx.fillStyle = pattern;
    ctx.translate(wrap(pass.phaseX), wrap(pass.phaseY));
    ctx.fillRect(-tilePx, -tilePx, pass.size + tilePx * 2, pass.size + tilePx * 2);
    ctx.restore();
  }

  // Patterns belong to the context that made them, so they are cached per pass.
  function patternOf(ctx, cache, name, tile) {
    if (cache[name] === undefined) cache[name] = (tile && ctx.createPattern(tile, 'repeat')) || null;
    return cache[name];
  }

  // The recording front-end shared by both canvases: a Graphics-shaped object
  // whose strokes are buffered as ops (the passes below need the network more
  // than once) and replayed by commit().
  function beginCanvasPass(scene, texKey, alpha, visible = true) {
    if (typeof document === 'undefined' || !scene.textures || !scene.roadGeomContainer) return null;
    const pad = CELL_PX * 2;
    const size = Math.ceil(scene.viewSize + pad * 2);
    const originX = scene.viewLeft - pad, originY = scene.viewTop - pad;
    if (scene.textures.exists(texKey)) scene.textures.remove(texKey);
    const tex = scene.textures.createCanvas(texKey, size, size);
    if (!tex) return null;
    const ctx = tex.getContext();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const img = scene.add.image(originX, originY, texKey).setOrigin(0, 0).setAlpha(alpha);
    if (!visible && img.setVisible) img.setVisible(false);
    scene.roadGeomContainer.add(img);
    const pass = {
      ctx, tex, size, originX, originY, image: img,
      ops: [], decorOps: [], erases: [], pats: {}, scratch: [],
      // World origin's position in this canvas — see patternFill.
      phaseX: 0, phaseY: 0,
    };
    let curStyle = { w: 1, c: ROAD_COLOR };
    let curPts = null;
    let decorClip = null;
    pass.target = {
      clear() {
        pass.ops = []; pass.decorOps = []; pass.erases = []; curPts = null; decorClip = null;
        ctx.clearRect(0, 0, size, size);
      },
      // The alpha is carried by the IMAGE, so strokes are always opaque and
      // the alpha argument is deliberately ignored.
      lineStyle(w, c, alpha, pavement) { curStyle = { w, c: c == null ? ROAD_COLOR : c, ...pavement }; },
      beginPath() { curPts = []; },
      moveTo(x, y) { curPts.push(x - originX, y - originY); },
      lineTo(x, y) { curPts.push(x - originX, y - originY); },
      strokePath() {
        if (curPts && curPts.length >= 4) pass.ops.push({ ...curStyle, pts: curPts });
        curPts = null;
      },
      // Punch a cell-sized hole in the finished band. Recorded and applied
      // after every paint pass, since an immediate clearRect would be
      // repainted by the repair pass.
      eraseRect(x, y, w, h) { pass.erases.push([x - originX, y - originY, w, h]); },
      // Track furniture (ties + rails): stroked plain in commit() after the
      // gravel (stays crisp) and before the erases (keep-out punches it out).
      decorPath(w, c, pts, alpha = 1, roadWidth, blend = 'source-over') {
        if (pts && pts.length >= 2) {
          pass.decorOps.push({ w, c, alpha, roadWidth, blend, clip: decorClip, pts: pts.map((p) => ({ x: p.x - originX, y: p.y - originY })) });
        }
      },
      edgePath(w, c, pts, alpha, roadWidth) {
        this.decorPath(w, c, pts, alpha, roadWidth, 'source-atop');
        if (pts?.length >= 2) pass.decorOps[pass.decorOps.length - 1].edge = true;
      },
      decorPolygon(c, pts, alpha = 1, roadWidth, blend = 'source-over') {
        if (pts && pts.length >= 3) {
          pass.decorOps.push({ w: 0, c, alpha, roadWidth, blend, fill: true, clip: decorClip,
            pts: pts.map(p => ({ x: p.x - originX, y: p.y - originY })) });
        }
      },
      setDecorClip(run, width, startRound, endRound, owner, priority, surface) {
        decorClip = run ? { width, startRound, endRound, owner, priority, surface,
          points: run.map(p => ({ x: p.x - originX, y: p.y - originY })) } : null;
        if (decorClip) {
          const xs=decorClip.points.map(p=>p.x),ys=decorClip.points.map(p=>p.y),r=width/2;
          decorClip.bounds=[Math.min(...xs)-r,Math.min(...ys)-r,Math.max(...xs)+r,Math.max(...ys)+r];
        }
      },
      cutPath(w, pts, roadWidth) { this.decorPath(w, 0, pts, 1, roadWidth, 'destination-out'); },
      texturePhase(x, y) { pass.phaseX = Math.round(x - originX); pass.phaseY = Math.round(y - originY); },
    };
    pass.target._pass = pass;
    return pass;
  }

  // Paint complete materials in physical-width order. A full-band knockout
  // prevents smaller cobbles showing through the transparent gaps of a larger
  // road. One reusable layer serves every width; scratch slots 0/1 remain the
  // existing material and edge masks. No pixel reads or per-way canvases.
  function* compositeWidthsSteps(pass, paintWidth) {
    const { ctx, size } = pass;
    ctx.clearRect(0, 0, size, size); yield;
    const widths = [...new Set(pass.ops.map(op => op.w))].sort((a, b) => a - b);
    for (const width of widths) {
      const ops = pass.ops.filter(op => op.w === width);
      const layer = scratchLayer(size, pass.scratch, 2);
      if (!layer) continue;
      yield* paintWidth({ ...pass, ctx: layer.ctx,
        ops: ops.filter(op => !op.coverageOnly),
        decorOps: pass.decorOps.filter(op => op.roadWidth === width),
        erases: [], pats: {}, tex: { refresh() {} } });
      // Small-road and path repairs clear their own width's unrepaired band.
      const repaired = ops.filter(op => op.coverageOnly && !op.surface);
      yield* eraseOpsSteps(layer.ctx, repaired);
      // Restored small roads must also yield to an UNRESTORED larger band.
      yield* eraseOpsSteps(layer.ctx, (pass.occluders || []).filter(op => op.w > width));
      yield* eraseOpsSteps(ctx, ops);
      ctx.drawImage(layer.canvas, 0, 0); yield;
    }
    for (const [x, y, w, h] of pass.erases) { ctx.clearRect(x, y, w, h); yield; }
    pass.tex.refresh(); yield;
  }
  function* commitBaseSteps(pass) { yield* compositeWidthsSteps(pass, paintBaseWidthSteps); }
  function* commitRestoredSteps(pass) { yield* compositeWidthsSteps(pass, paintRestoredWidthSteps); }

  // Clip a detail group to its owning interval, not merely the whole width
  // network. Otherwise a chipped paver can spill into an adjacent repair or
  // a same-width crossing. Segment quads + round joins match the band stroke;
  // repair endpoints stay flat. One clip per group, no new canvases/pixel reads.
  function clipDecorRun(ctx, clip) {
    const { points, width, startRound, endRound } = clip, r = width / 2;
    ctx.beginPath();
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (!len) continue;
      const nx = -dy * r / len, ny = dx * r / len;
      ctx.moveTo(a.x - nx, a.y - ny); ctx.lineTo(b.x - nx, b.y - ny);
      ctx.lineTo(b.x + nx, b.y + ny); ctx.lineTo(a.x + nx, a.y + ny); ctx.closePath();
    }
    for (let i = 0; i < points.length; i++) {
      if ((i === 0 && !startRound) || (i === points.length - 1 && !endRound)) continue;
      const p = points[i]; ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    ctx.clip();
  }
  function decorClipsOverlap(a, b) {
    return a.bounds[0] < b.bounds[2] && a.bounds[2] > b.bounds[0]
      && a.bounds[1] < b.bounds[3] && a.bounds[3] > b.bounds[1];
  }
  // Subtract convex stroke pieces one at a time: one even-odd compound path
  // for a whole bent band would XOR overlapping join pieces back into view.
  function excludeDecorRun(ctx, clip, size, edge) {
    const points=clip.points,r=clip.width*(edge ? (clip.surface==='md' ? .455 : .32) : .5);
    const begin=()=>{ctx.beginPath();ctx.rect(0,0,size,size);};
    for(let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
      if(!len)continue;
      const nx=-dy*r/len,ny=dx*r/len;
      begin();ctx.moveTo(a.x-nx,a.y-ny);ctx.lineTo(b.x-nx,b.y-ny);
      ctx.lineTo(b.x+nx,b.y+ny);ctx.lineTo(a.x+nx,a.y+ny);ctx.closePath();ctx.clip('evenodd');
    }
    for(let i=0;i<points.length;i++) {
      // Source pieces often meet at a geographic junction. Their rounded
      // material caps extend beyond the final paver; claiming that cap would
      // erase the connecting road's details and leave a bare semicircle.
      if(i===0||i===points.length-1)continue;
      begin();const p=points[i];ctx.moveTo(p.x+r,p.y);ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.clip('evenodd');
    }
  }
  function* paintRoadDecorSteps(pass) {
    const { ctx } = pass;
    releaseDecorClip(ctx);
    const clips=[...new Set(pass.decorOps.map(op=>op.clip).filter(Boolean))];
    let activeClip = null, activeEdge = false;
    for (const op of pass.decorOps) {
      if (op.clip !== activeClip || !!op.edge !== activeEdge) {
        if (activeClip) releaseDecorClip(ctx);
        activeClip = op.clip; activeEdge = !!op.edge;
        if (activeClip) {
          ctx.save(); activeDecorClips.add(ctx); clipDecorRun(ctx, activeClip);
          for(const other of clips) {
            if(other.owner===activeClip.owner||!decorClipsOverlap(activeClip,other))continue;
            // A through-road owns interior stonework at equal-width junctions.
            // Side channels instead stop at each other's channel inset so the
            // network's T corners connect without interior rails or dead ends.
            if(activeEdge||other.priority>activeClip.priority
                ||other.priority===activeClip.priority&&other.owner<activeClip.owner) {
              excludeDecorRun(ctx,other,pass.size,activeEdge);
            }
          }
        }
      }
      ctx.globalAlpha = op.alpha;
      ctx.globalCompositeOperation = op.blend || 'source-over';
      ctx.lineWidth = op.w;
      ctx.strokeStyle = cssOf(op.c);
      ctx.beginPath();
      ctx.moveTo(op.pts[0].x, op.pts[0].y);
      for (let i = 1; i < op.pts.length; i++) ctx.lineTo(op.pts[i].x, op.pts[i].y);
      if (op.fill) { ctx.closePath(); ctx.fillStyle = cssOf(op.c); ctx.fill(); }
      else ctx.stroke();
      yield;
    }
    if (activeClip) releaseDecorClip(ctx);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  // Static map review shares interval clipping and junction ownership.
  function paintSurfaceDecor(ctx, decorOps, size) {
    drainSteps(paintSurfaceDecorSteps(ctx, decorOps, size));
  }
  function paintSurfaceDecorSteps(ctx, decorOps, size) {
    return paintRoadDecorSteps({ ctx, decorOps, size });
  }

  function surfaceTile(op, restored) {
    return op.surface ? global.RoadSurfaces?.tile(op.surface, restored)
      : selectedRoadTile(op.variant, restored);
  }

  // ── The dilapidated pass ─────────────────────────────────────────────────
  // The canvas pass is a generator so the live renderer can build a hidden
  // back-buffer within a time budget. The synchronous wrapper preserves the
  // direct/headless contract used by tools and tests.
  function* paintBaseWidthSteps(pass) {
    const { ctx, size } = pass;
    ctx.clearRect(0, 0, size, size); yield;
    // Only legacy surfaces and rail get a continuous bed. Selected roads
    // paint directly over terrain so transparent joints reveal that terrain.
    const bedOps = pass.ops.filter(op => op.c === RAIL_COLOR || (!op.surface && !selectedRoadTile(op.variant, false)));
    yield* strokeOpsSteps(ctx, bedOps, 0);
    const noise = patternOf(ctx, pass.pats, 'edge', edgeNoiseTile());
    if (noise && pass.ops.length) {
      patternFill(ctx, pass, noise, 'destination-out', STONE_TILE_PX); yield;
      // Repair the interior: the bites survive only in the outer fringe.
      yield* strokeOpsSteps(ctx, bedOps, -EDGE_FRINGE_PX);
    }
    // source-atop keeps the stones inside the nibbled silhouette; laid BEFORE
    // the track furniture so ties and rails stay untextured.
    const stones = patternOf(ctx, pass.pats, 'stone', stoneTile());
    if (stones) { patternFill(ctx, pass, stones, 'source-atop', STONE_TILE_PX); yield; }
    // Apply exact source pavers inside each existing road mask. Rail furniture
    // retains its ballast; every pattern remains phased to world coordinates.
    const materialGroups = new Map();
    for (const op of pass.ops) {
      if (op.c === RAIL_COLOR) continue;
      const id = op.surface ? 'surface:' + op.surface : op.variant || '';
      if (!materialGroups.has(id)) materialGroups.set(id, []);
      materialGroups.get(id).push(op);
    }
    for (const [variant, ops] of materialGroups) {
      const tile = surfaceTile(ops[0], false);
      const layer = scratchLayer(size, pass.scratch, 0);
      if (!layer) continue;
      yield* strokeOpsSteps(layer.ctx, ops, 0);
      const pat = tile && patternOf(layer.ctx, pass.pats, 'ra:' + variant, tile);
      if (pat) patternFill(layer.ctx, pass, pat, 'source-in', tile.width);
      // Neutral alpha shoulders reveal the actual landcover. A coloured
      // grass fringe would incorrectly follow this material onto sand/stone.
      if (ops[0].surface === 'md') softenEdge(layer, size, ops, pass.scratch, 1);
      ctx.save(); ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(layer.canvas, 0, 0); ctx.restore(); yield;
    }
    for (const row of [...(global.StreetVariants?.STREET_VARIANTS || []), global.StreetVariants?.SUPPRESSED_STYLE].filter(Boolean)) {
      if (!row.stone?.pattern || (row.stone.pattern !== 'rift' && selectedRoadTile(row.id, false))) continue;
      const ops = pass.ops.filter((op) => op.variant === row.id);
      if (!ops.length) continue;
      const layer = scratchLayer(size, pass.scratch, 0);
      if (!layer) continue;
      const tile = document.createElement('canvas'); tile.width = tile.height = STONE_TILE_PX;
      paintPattern(tile.getContext('2d'), STONE_TILE_PX, row.stone.pattern, row.stone.accent);
      const pat = layer.ctx.createPattern(tile, 'repeat');
      yield* strokeOpsSteps(layer.ctx, ops, 0);
      // Burned Row keeps its original dark joints underneath the glowing cracks.
      const embers = row.stone.pattern === 'embers';
      if (row.stone.pattern === 'rift' && !selectedRoadTile(row.id, false)) {
        yield* strokeOpsSteps(ctx, ops, 0);
      }
      if (embers) {
        const stone = patternOf(layer.ctx, pass.pats, 'ember-stone', stoneTile(true));
        if (stone) patternFill(layer.ctx, pass, stone, 'source-atop', STONE_TILE_PX);
      }
      if (pat) patternFill(layer.ctx, pass, pat, embers ? 'source-atop' : 'source-in', STONE_TILE_PX);
      ctx.save(); ctx.globalCompositeOperation = 'source-atop';
      ctx.drawImage(layer.canvas, 0, 0); ctx.restore(); yield;
    }
    // Weathering, on the ROADS only (rail is ballast). The road ops alone are
    // replayed on a scratch layer, the tile composited 'source-in' against
    // THAT, and the result drawn back source-atop (re-stroking the rail runs
    // plain would wipe their gravel, and a clip can't be built from a stroke).
    // Rail is identified by its colour: RAIL_COLOR has exactly one source.
    const roadOps = pass.ops.filter((op) => !op.surface && op.c !== RAIL_COLOR && op.variant !== 'suppressed'
      && !selectedRoadTile(op.variant, false)
      && !global.StreetVariants?.VARIANT_BY_ID[op.variant]?.hotRoad);
    if (roadOps.length) {
      const layer = scratchLayer(size, pass.scratch, 0);
      const tile = weatherTile();
      if (layer && tile) {
        // The repaired width, so weathering never lands in the nibbled fringe.
        yield* strokeOpsSteps(layer.ctx, roadOps, -EDGE_FRINGE_PX);
        const pat = layer.ctx.createPattern(tile, 'repeat');
        if (pat) {
          patternFill(layer.ctx, pass, pat, 'source-in', WEATHER_TILE_PX);
          ctx.save();
          ctx.globalCompositeOperation = 'source-atop';
          ctx.drawImage(layer.canvas, 0, 0);
          ctx.restore(); yield;
        }
      }
    }
    yield* paintRoadDecorSteps(pass);
    // Applied LAST so the keep-out holes punch through band, gravel, cracks and track.
    for (const [x, y, w, h] of pass.erases) { ctx.clearRect(x, y, w, h); yield; }
    pass.tex.refresh(); yield;
  }
  function commitBase(pass) { drainSteps(commitBaseSteps(pass)); }

  // ── The restored pass ────────────────────────────────────────────────────
  // No edge NIBBLE: a rebuilt street is whole. Its outline is feathered as a
  // last step (see "The patch is SOFT") so the setts stay clean.
  // Each width retains separate theme masks because clean tiles differ.
  // The outer compositor lays larger roads over smaller roads and paths.
  function* paintRestoredWidthSteps(pass) {
    const { ctx, size } = pass;
    ctx.clearRect(0, 0, size, size); yield;
    // Palette colours are not identities: a dark hedge road and park path
    // may share black stone but still need their own mortar and pattern.
    const themes = new Map();
    for (const op of pass.ops) {
      const key = `${op.surface || ''}|${!!op.isPath}|${op.variant || ''}`;
      if (!themes.has(key)) themes.set(key, { isPath: !!op.isPath, variant: op.variant, surface: op.surface, ops: [] });
      themes.get(key).ops.push(op);
    }
    for (const { isPath, variant, surface, ops } of [...themes.values()].sort((a, b) => Number(a.isPath) - Number(b.isPath))) {
      const palette = global.StreetVariants?.pavementFor(variant);
      const stoneColor = palette?.restored, pattern = palette?.pattern, accent = palette?.accent;
      if (!ops.length) continue;
      const layer = scratchLayer(size, pass.scratch, 0);
      if (!layer) break;
      const lx = layer.ctx;
      const selected = surfaceTile(ops[0], true);
      const tile = selected || (!surface && cleanTile(isPath, stoneColor, pattern, accent));
      const pat = tile && lx.createPattern(tile, 'repeat');
      yield* strokeOpsSteps(lx, ops, 0);
      if (pat) patternFill(lx, pass, pat, selected ? 'source-in' : 'source-atop', tile.width);
      if (!selected && !surface && pattern !== 'rift') {
        // Ordinary repairs retain the pale stone kerb.
        lx.save();
        lx.globalCompositeOperation = 'source-atop';
        yield* strokeOpsSteps(lx, ops, 0, `rgba(255,255,255,${KERB_ALPHA})`);
        yield* strokeOpsSteps(lx, ops, -KERB_INSET_PX);
        lx.restore();
        if (pat) patternFill(lx, pass, pat, 'source-atop', tile.width);
      }
      softenEdge(layer, size, ops, pass.scratch, 1);
      if (pattern === 'rift') yield* paintRiftBorderSteps(lx, size, ops, pass.scratch);
      ctx.drawImage(layer.canvas, 0, 0); yield;
    }
    yield* paintRoadDecorSteps(pass);
    for (const [x, y, w, h] of pass.erases) { ctx.clearRect(x, y, w, h); yield; }
    pass.tex.refresh(); yield;
  }
  function commitRestored(pass) { drainSteps(commitRestoredSteps(pass)); }

  // Trace the union of restored road bands, not the repeating texture tile.
  // Removing the inset leaves a thin continuous edge around bends and ends.
  function* paintRiftBorderSteps(cx, size, ops, pool) {
    const border = scratchLayer(size, pool, 1);
    if (!border) return;
    const ink = global.StreetVariants.SUPPRESSED_STYLE.stone.accent;
    yield* strokeOpsSteps(border.ctx, ops, 0, ink);
    border.ctx.globalCompositeOperation = 'destination-out';
    yield* strokeOpsSteps(border.ctx, ops, -3, '#000');
    border.ctx.globalCompositeOperation = 'source-over';
    cx.save();
    cx.shadowColor = ink; cx.shadowBlur = 4;
    cx.globalAlpha = .7;
    cx.drawImage(border.canvas, 0, 0);
    cx.restore();
    yield;
  }
  function paintRiftBorder(cx, size, ops, pool) {
    drainSteps(paintRiftBorderSteps(cx, size, ops, pool));
  }

  function canvasTarget(scene) {
    if (scene._roadGeomTarget) return scene._roadGeomTarget;
    const pass = beginCanvasPass(scene, TEX_KEY, ALPHA);
    if (!pass) return null;
    pass.target.commit = () => commitBase(pass);
    scene._roadGeomTarget = pass.target;
    return pass.target;
  }

  function canvasRestoredTarget(scene) {
    if (scene._roadRestoredTarget) return scene._roadRestoredTarget;
    const pass = beginCanvasPass(scene, RESTORED_TEX_KEY, RESTORED_ALPHA);
    if (!pass) return null;
    pass.target.commit = () => commitRestored(pass);
    scene._roadRestoredTarget = pass.target;
    // The live Graphics (drawLive) belongs above both images.
    const c = scene.roadGeomContainer;
    if (scene.roadLiveGfx && c && c.bringToTop) c.bringToTop(scene.roadLiveGfx);
    return pass.target;
  }

  // Canvas scenes keep one hidden base/restored pair as a back-buffer. A
  // walking rebuild paints and uploads that pair over several updates while
  // the old pair remains aligned and visible, then swaps both images together.
  // The first paint and teleports remain synchronous: there is no retained
  // padded picture that can cover those frames.
  function ensureRoadStage(scene) {
    if (scene._roadStageBasePass && scene._roadStageRestoredPass)
      return { base: scene._roadStageBasePass, restored: scene._roadStageRestoredPass };
    const base = beginCanvasPass(scene, STAGE_TEX_KEY, ALPHA, false);
    const restored = beginCanvasPass(scene, STAGE_RESTORED_TEX_KEY, RESTORED_ALPHA, false);
    if (!base || !restored) return null;
    base.target.commit = () => commitBase(base);
    restored.target.commit = () => commitRestored(restored);
    scene._roadStageBasePass = base;
    scene._roadStageRestoredPass = restored;
    const c = scene.roadGeomContainer;
    if (scene.roadLiveGfx && c && c.bringToTop) c.bringToTop(scene.roadLiveGfx);
    return { base, restored };
  }

  function setPassVisible(pass, visible) {
    if (pass?.image?.setVisible) pass.image.setVisible(visible);
    else if (pass?.image) pass.image.visible = visible;
  }

  function swapRoadStage(scene) {
    const oldBase = scene._roadGeomTarget?._pass;
    const oldRestored = scene._roadRestoredTarget?._pass;
    const newBase = scene._roadStageBasePass;
    const newRestored = scene._roadStageRestoredPass;
    if (!oldBase || !oldRestored || !newBase || !newRestored) return false;
    setPassVisible(oldBase, false); setPassVisible(oldRestored, false);
    setPassVisible(newBase, true); setPassVisible(newRestored, true);
    scene._roadGeomTarget = newBase.target;
    scene._roadRestoredTarget = newRestored.target;
    scene._roadStageBasePass = oldBase;
    scene._roadStageRestoredPass = oldRestored;
    return true;
  }

  function* roadRebuildSteps(scene, tiles, paint, baseCellIX, baseCellIY, stage) {
    const proj = overlayProjection(scene, paint.fracX, paint.fracY);
    yield* rebuildBaseSteps(scene, tiles, proj, baseCellIX, baseCellIY, stage.base.target);
    stage.restored.occluders = stage.base.ops;
    yield* rebuildRestoredSteps(scene, tiles, proj, baseCellIX, baseCellIY, stage.restored.target);
  }

  const roadNow = () => (typeof performance !== 'undefined' && performance.now)
    ? performance.now() : Date.now();
  function runRoadSlice(iterator, budgetMs = ROAD_REBUILD_SLICE_MS, now = roadNow) {
    const t0 = now();
    let result = { done: false }, steps = 0, ms = 0;
    do {
      result = iterator.next(); steps++;
      ms = now() - t0;
    } while (!result.done && ms < budgetMs);
    return { done: result.done, steps, ms };
  }

  function sameRoadPaintInputs(a, b) {
    return !!a && !!b && a.key === b.key && a.inputs.length === b.inputs.length
      && a.inputs.every((old, i) => old[0] === b.inputs[i][0]
        && old[1] === b.inputs[i][1] && old[2] === b.inputs[i][2]);
  }

  function startRoadJob(scene, tiles, paint, baseCellIX, baseCellIY) {
    const stage = ensureRoadStage(scene);
    if (!stage) return null;
    const job = { paint, steps: roadRebuildSteps(scene, tiles, paint, baseCellIX, baseCellIY, stage) };
    scene._roadRebuildJob = job;
    return job;
  }

  function advanceRoadJob(scene) {
    const job = scene._roadRebuildJob;
    if (!job) return null;
    const slice = runRoadSlice(job.steps);
    const B = (typeof window !== 'undefined') ? window.__boot : null;
    if (B) {
      B.tick('road overlay rebuild', slice.ms);
      B.count?.('road overlay rebuild steps', slice.steps);
    }
    return slice;
  }

  function publishRoadJob(scene, frame) {
    const job = scene._roadRebuildJob;
    if (!job) return null;
    const offset = retainedOverlayOffset(scene, job.paint, frame);
    if (!offset || !swapRoadStage(scene)) {
      scene._roadRebuildJob = null;
      return null;
    }
    scene._roadGeomFrame = job.paint;
    scene._roadGeomKey = job.paint.key;
    scene._roadRebuildJob = null;
    return offset;
  }

  // Prefer a scene-provided Graphics-shaped object (the headless tests inject
  // one); otherwise build the canvas adapter. The restored pass has no fallback.
  function strokeTarget(scene) {
    return scene.roadGeomGfx || canvasTarget(scene);
  }
  function restoredTarget(scene) {
    return scene.roadRestoredGfx || canvasRestoredTarget(scene);
  }

  function invalidate(scene) {
    if (scene) {
      scene._roadGeomKey = null;
      scene._roadRebuildJob = null;
    }
  }

  // The world→screen transform is a pure translation, so the geometry is drawn
  // ONCE at the cell-snapped camera position and the container is scrolled by
  // the sub-cell fraction every frame.
  function draw(scene) {
    const g = strokeTarget(scene);
    if (!g) return;
    const container = scene.roadGeomContainer;
    // Always on at the surface; only depth gates it (cave tiles have no MVT layers).
    const on = (scene.depth ?? 0) === 0;
    if (container) container.setVisible(on);
    if (!on) {
      scene._roadRebuildJob = null;
      if (scene._roadGeomKey !== null) {
        g.clear();
        if (g.commit) g.commit();
        // Only an already-existing restored pass is blanked, never built here.
        const r = scene.roadRestoredGfx || scene._roadRestoredTarget;
        if (r) { r.clear(); if (r.commit) r.commit(); }
        scene._roadGeomKey = null;
      }
      return;
    }

    // Camera anchor, not the body (coords.js overlayFrame → viewAnchorCell).
    // The rebuild key is the snapped anchor cell plus which of the 3×3 tiles
    // have their MVT layers, so a tile that finishes loading (or is rebuilt)
    // repaints even while the player stands still.
    const frame = overlayFrame(scene, (entry) => !!entry.layers);
    const { baseCellIX, baseCellIY, tiles } = frame;
    // The STREETS epoch, bumped by Streets.restore, repaints the restored
    // canvas after a restore and moves only when something changed.
    const epoch = (typeof Streets !== 'undefined' && scene.save) ? Streets.epoch(scene.save) : 0;
    const previous = scene._roadGeomKey ? scene._roadGeomFrame : null;
    const paint = overlayPaintFrame(scene, frame, previous, epoch);
    let offset = paint, handled = false;

    // A tile/epoch change supersedes a half-built back-buffer. Ordinary camera
    // motion does not: the paint key is unchanged and the new pair can scroll
    // from its own anchor when it becomes active.
    let job = scene._roadRebuildJob;
    if (job && !sameRoadPaintInputs(job.paint, paint)) {
      scene._roadRebuildJob = null;
      job = null;
    }
    if (job) {
      const retained = retainedOverlayOffset(scene, previous, frame);
      if (!retained) {
        // The camera outran both the active pad and the in-flight pad. Drop the
        // back-buffer; the synchronous teleport path below paints this frame.
        scene._roadRebuildJob = null;
      } else {
        offset = retained;
        handled = true;
        if (claimOverlayRebuild(scene, 'road', false)) {
          const slice = advanceRoadJob(scene);
          if (slice?.done) {
            const published = publishRoadJob(scene, frame);
            if (published) offset = published;
            else handled = false;
          }
        }
      }
    }

    if (!handled && paint.rebuild) {
      // Null = the retained paint cannot follow the anchor (a teleport
      // outran its pad): spend this update's upload rather than show stale
      // geometry for a frame.
      const retained = retainedOverlayOffset(scene, previous, frame);
      if (claimOverlayRebuild(scene, 'road', !retained)) {
        const canStage = previous && retained && !scene.roadGeomGfx && !scene.roadRestoredGfx
          && scene._roadGeomTarget?._pass && scene._roadRestoredTarget?._pass;
        if (canStage && startRoadJob(scene, tiles, paint, baseCellIX, baseCellIY)) {
          // The committed pair remains the picture until BOTH hidden textures
          // are painted and uploaded. Scroll it from its retained anchor.
          offset = retained;
          const slice = advanceRoadJob(scene);
          if (slice?.done) {
            const published = publishRoadJob(scene, frame);
            if (published) offset = published;
          }
        } else {
          scene._roadGeomFrame = paint;
          scene._roadGeomKey = paint.key;
          timedOverlayRebuild('road overlay rebuild',
            () => rebuild(scene, tiles, paint.fracX, paint.fracY, baseCellIX, baseCellIY));
        }
      } else {
        // Another overlay took this update's upload. Keep this padded road
        // paint aligned from ITS old anchor; next frame recomputes from latest
        // state rather than replaying a stale queued closure.
        offset = retained;
      }
    }
    if (container) container.setPosition(-offset.fracX * CELL_PX, -offset.fracY * CELL_PX);
  }

  // ── Keep-out ─────────────────────────────────────────────────────────────
  // The band has no business on open water or a building's floor. Both are
  // cell-shaped, so the whole network is drawn first and the offending cells
  // punched back out (one clearRect per cell, only on a rebuild).
  //
  // The projection is the cell-snapped one the strokes use: the cell `ox`
  // columns east and `oy` rows south of the player's own cell lands at
  // (viewCenterX + ox*CELL_PX, viewCenterY + oy*CELL_PX). Only the padded
  // viewport is walked.
  function keepOut(scene, g, baseCellIX, baseCellIY) {
    if (!g.eraseRect || baseCellIX == null) return;
    // The building half only applies while buildings ARE their cells. In
    // polygonal mode (building_overlay.js) the footprint is drawn from its
    // source ring ABOVE this layer, so punching cells out would cut a staircase
    // of holes in the road. Water is unconditional.
    const polyB = typeof BuildingOverlay !== 'undefined' && BuildingOverlay.enabled();
    const PAD = CELL_PX * 2;
    const minX = scene.viewLeft - PAD, maxX = scene.viewLeft + scene.viewSize + PAD;
    const minY = scene.viewTop  - PAD, maxY = scene.viewTop  + scene.viewSize + PAD;
    const ox0 = Math.floor((minX - scene.viewCenterX) / CELL_PX);
    const ox1 = Math.ceil((maxX - scene.viewCenterX) / CELL_PX);
    const oy0 = Math.floor((minY - scene.viewCenterY) / CELL_PX);
    const oy1 = Math.ceil((maxY - scene.viewCenterY) / CELL_PX);
    // Each row is read on ITS tile row's grid (coords.js), with the row band's
    // column shift and screen phase (viewBand) across a seam whose grid differs
    // from the anchor's — the cells drawCells paints in those slots.
    const pc = scene.cellsForRow ? viewAnchorCell(scene) : null;
    const t0 = {};
    // Tile lookups are memoised: a padded viewport spans at most 4 tiles.
    let curTX = null, curTY = null, curGrid = null;
    for (let oy = oy0; oy <= oy1; oy++) {
      const acy = baseCellIY + oy;
      const band = viewBand(scene, pc, acy);
      absCellToTile(scene, baseCellIX + band.dX, acy, t0);
      const ty = t0.ty, iy = t0.iy, N = t0.n;
      const shift = absColShift(scene, ty);
      const phase = Math.round(band.phaseX);
      for (let ox = ox0; ox <= ox1; ox++) {
        const lx = baseCellIX + ox + band.dX - shift;
        const tx = Math.floor(lx / N), ix = lx - tx * N;
        if (tx !== curTX || ty !== curTY) {
          curTX = tx; curTY = ty;
          const e = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
          curGrid = (e && e.grid) || null;
        }
        if (!curGrid) continue;
        const t = curGrid[iy * N + ix];
        if (t !== WATER_T && (polyB || !WorldGen.isBuildingTerrain(t))) continue;
        g.eraseRect(scene.viewCenterX + ox * CELL_PX + phase,
                    scene.viewCenterY + oy * CELL_PX, CELL_PX, CELL_PX);
      }
    }
  }

  // Split one polyline (WORLD METRES) into runs of consecutive ON-SCREEN
  // segments and hand each to `add`; a run breaks wherever a segment is wholly
  // outside the padded viewport (else the skip draws a straight shortcut).
  function emitRuns(pts, proj, add) {
    const { projX, projY, minX, maxX, minY, maxY } = proj;
    let px = projX(pts[0].x), py = projY(pts[0].y);
    let run = [{ x: px, y: py }], walked = 0, startPx = 0;
    for (let i = 1; i < pts.length; i++) {
      const qx = projX(pts[i].x), qy = projY(pts[i].y);
      const offscreen =
        (px < minX && qx < minX) || (px > maxX && qx > maxX) ||
        (py < minY && qy < minY) || (py > maxY && qy > maxY);
      const distance = Math.hypot(qx - px, qy - py);
      if (offscreen) { add(run, startPx); run = [{ x: qx, y: qy }]; startPx = walked + distance; }
      else run.push({ x: qx, y: qy });
      walked += distance; px = qx; py = qy;
    }
    add(run, startPx);
  }

  // Stroke a style-bucketed collection — smallest first, larger roads on top.
  // Sorted rather than insertion-ordered so
  // draw order doesn't depend on tile load order; ties break on colour and
  // pavement identity.
  function* strokeBucketsSteps(g, runsByStyle, alpha) {
    const styles = [...runsByStyle.values()]
      .sort((a, b) => (a.widthPx - b.widthPx) || (a.color - b.color)
        || (Number(!!a.isPath) - Number(!!b.isPath)) || String(a.variant || '').localeCompare(String(b.variant || '')));
    for (const { widthPx, color, runs, variant, isPath, surface, coverageOnly, cap, startRound, endRound } of styles) {
      g.lineStyle(widthPx, color, alpha, { variant, isPath, surface, coverageOnly, cap, startRound, endRound });
      for (const run of runs) {
        g.beginPath();
        g.moveTo(run[0].x, run[0].y);
        for (let i = 1; i < run.length; i++) g.lineTo(run[i].x, run[i].y);
        g.strokePath(); yield;
      }
    }
  }

  // Iterate every transportation LINE of every tile in the frame:
  // Yield the feature, line, projection scale, origin and owning tile.
  // Lot lanes normally never reach here (WorldGen.isLotLane); the check below
  // is belt and braces for a layer that skipped the rasterizer.
  function* transportLines(tiles) {
    for (const { tx, ty, entry } of tiles) {
      const tileEdgeM = entry.tileEdgeM;
      const originMx = tx * tileEdgeM;
      const originMy = ty * tileEdgeM;
      const tileKey = WorldGen.tileKey(tx, ty);
      for (const layer of entry.layers) {
        if (layer.name !== 'transportation') continue;
        const mvtToM = tileEdgeM / (layer.extent || MVT_EXTENT);
        for (let fi = 0; fi < layer.features.length; fi++) {
          const f = layer.features[fi];
          if (f.type !== 2 || !f.geom) continue;   // lines only (2 = LineString)
          if (WorldGen.isLotLane(f.tags)) continue;
          for (let i = 0; i < f.geom.length; i++) {
            const line = f.geom[i];
            if (!line || line.length < 2) continue;
            yield { f, line, i, mvtToM, originMx, originMy, tileKey, entry, fi };
          }
        }
      }
    }
  }

  function rebuild(scene, tiles, fracX, fracY, baseCellIX, baseCellIY) {
    // Cell-snapped projection from the camera anchor (the container re-applies
    // the sub-cell offset) and the padded cull bounds. Both passes share it, so
    // the restored metres land exactly on the band they were restored from.
    const proj = overlayProjection(scene, fracX, fracY);
    drainSteps(rebuildBaseSteps(scene, tiles, proj, baseCellIX, baseCellIY, strokeTarget(scene)));
    drainSteps(rebuildRestoredSteps(scene, tiles, proj, baseCellIX, baseCellIY, restoredTarget(scene)));
  }

  // Home changes the local presentation, never the shared street metadata.
  // Split exactly at its circular boundary, keeping contiguous runs joined.
  function homeRoadRuns(scene, pts) {
    const home = global.HomeVariant?.anchor(scene);
    if (!home) return [{ pts, home: false }];
    const radius = HomeVariant.RADIUS_M, runs = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      if (!len2) continue;
      const ox = a.x - home.x, oy = a.y - home.y;
      const dot = ox * dx + oy * dy;
      const disc = dot * dot - len2 * (ox * ox + oy * oy - radius * radius);
      const cuts = [0, 1];
      if (disc > 0) for (const t of [(-dot - Math.sqrt(disc)) / len2, (-dot + Math.sqrt(disc)) / len2]) {
        if (t > 0 && t < 1) cuts.push(t);
      }
      cuts.sort((a, b) => a - b);
      for (let j = 1; j < cuts.length; j++) {
        const lo = cuts[j - 1], hi = cuts[j], mid = (lo + hi) / 2;
        const inside = (ox + dx * mid) ** 2 + (oy + dy * mid) ** 2 < radius * radius;
        const start = { x: a.x + dx * lo, y: a.y + dy * lo };
        const end = { x: a.x + dx * hi, y: a.y + dy * hi };
        const prior = runs[runs.length - 1];
        if (prior && prior.home === inside) prior.pts.push(end);
        else runs.push({ pts: [start, end], home: inside });
      }
    }
    return runs;
  }

  // Opt-in seam study: one transverse joint at an actual change of material,
  // never at a source/tile endpoint or between equal adjacent variants.
  function variantSeams(line, scale, styles) {
    const sorted = [...styles].sort((a, b) => a.a - b.a);
    const out = [], length = Streets.lineLengthM(line, scale);
    for (let i = 1; i < sorted.length; i++) {
      const before = sorted[i - 1], after = sorted[i], at = after.a;
      if (before.variant === after.variant || Math.abs(before.b - at) > 1e-5
          || at <= 1e-5 || at >= length - 1e-5) continue;
      const p = Streets.pointAtM(line, scale, at);
      const off = Streets.pointAtM(line, scale, at, 1);
      out.push({ ...p, nx: off.x - p.x, ny: off.y - p.y, at,
        before: before.variant, after: after.variant });
    }
    return out;
  }
  function emitVariantSeams(scene, g, line, scale, styles, originX, originY, widthPx, proj, restored) {
    if (!scene.roadVariantSeams || !g.decorPath || !styles) return;
    for (const seam of variantSeams(line, scale, styles)) {
      if (restored && !Streets.covers(restored, seam.at)) continue;
      const wx = originX + seam.x, wy = originY + seam.y;
      if (homeRoadRuns(scene, [{ x: wx - .01, y: wy }, { x: wx + .01, y: wy }])[0]?.home) continue;
      const x = proj.projX(wx), y = proj.projY(wy);
      const half = widthPx * .44;
      const pts = [{ x: x - seam.nx * half, y: y - seam.ny * half },
        { x: x + seam.nx * half, y: y + seam.ny * half }];
      g.decorPath(3, 0x4c4b40, pts, .8, widthPx);
      g.decorPath(1.2, 0xc7bda0, pts, .95, widthPx);
    }
  }

  function emitSurfaceInterval(scene, g, rec, proj, widthPx, surface, restored, a, b, coverageOnly, add) {
    if (!(b > a)) return;
    const { line, mvtToM, originMx, originMy } = rec;
    const length = Streets.lineLengthM(line, mvtToM), pxPerM = CELL_PX / scene.cellM;
    const pts = Streets.subLineM(line, mvtToM, a, b)
      .map(p => ({ x: originMx + p.x, y: originMy + p.y }));
    // Keep bend normals from the whole source way when a repair or viewport
    // clips a segment. Recomputing them from a shortened run shifts its stones.
    const sourceRun = !coverageOnly && line.map(p => ({
      x: proj.projX(originMx + p.x * mvtToM), y: proj.projY(originMy + p.y * mvtToM),
    }));
    const decor = g.decorPath && {
      decorPath(w, color, points, alpha, width) { g.decorPath(w, color, points, alpha, width, 'source-atop'); },
      decorPolygon: g.decorPolygon && ((color, points, alpha, width) => g.decorPolygon(color, points, alpha, width, 'source-atop')),
      edgePath: g.edgePath && ((w, color, points, alpha, width) => g.edgePath(w, color, points, alpha, width)),
      cutPath: g.cutPath && ((w, points, width) => g.cutPath(w, points, width)),
    };
    emitRuns(pts, proj, (run, offsetPx) => {
      if (run.length < 2) return;
      add(run, a > 1e-5, b < length - 1e-5);
      if (!coverageOnly && decor) {
        g.setDecorClip?.(run, widthPx, a <= 1e-5, b >= length - 1e-5,
          rec.tileKey + ':' + Streets.lineKey(rec.f, rec.i), length, surface);
        let runLength = 0;
        for (let i = 1; i < run.length; i++) runLength += Math.hypot(run[i].x-run[i-1].x, run[i].y-run[i-1].y);
        global.RoadSurfaces.decorate(scene, decor, run, widthPx, surface, restored,
          { sourceRun, startM: a + offsetPx / pxPerM, endM: a + (offsetPx + runLength) / pxPerM, pxPerM });
        g.setDecorClip?.(null);
      }
    });
  }

  // ── The dilapidated network ──────────────────────────────────────────────
  function* rebuildBaseSteps(scene, tiles, proj, baseCellIX, baseCellIY, g) {
    if (!g) return;
    g.clear(); yield;
    const { projX, projY } = proj;

    // Ways are collected into runs of ON-SCREEN segments, bucketed by stroke
    // STYLE (width, colour and pavement), and stroked as PATHS: segment-by-
    // segment drawing leaves a notch at every bend.
    const runsByStyle = new Map();   // width, colour, variant and path kind → runs
    const railRuns = [];             // rail-class runs, for the track furniture pass
    const addRun = (widthPx, color, run, isRail, variant, isPath, cutStart = false, cutEnd = false, surface = null, coverageOnly = false) => {
      if (run.length < 2) return;
      const k = `${widthPx}|${color}|${variant || ''}|${!!isPath}|${cutStart}|${cutEnd}|${surface || ''}|${coverageOnly}`;
      let bucket = runsByStyle.get(k);
      if (!bucket) { bucket = { widthPx, color, variant, isPath, surface, coverageOnly, cap: (surface || scene.roadVariantSeams) && (cutStart || cutEnd) ? 'butt' : 'round', startRound: !cutStart, endRound: !cutEnd, runs: [] }; runsByStyle.set(k, bucket); }
      bucket.runs.push(run);
      if (isRail) railRuns.push({ run, widthPx });
    };

    for (const r of transportLines(tiles)) {
      const { f, line, i, mvtToM, originMx, originMy, entry, fi } = r;
      const widthPx = widthPxFor(scene, f.tags);
      const color = colorFor(f.tags);
      const isRail = RAIL_CLASSES.has((f.tags && f.tags.class) || '');
      const surface = global.RoadSurfaces?.familyFor(f.tags);
      if (surface && typeof Streets !== 'undefined') {
        const length = Streets.lineLengthM(line, mvtToM);
        const repaired = Streets.intersect(Streets.restoredList(scene.save, r.tileKey, Streets.lineKey(f, i), Streets.isWalkingPath(f.tags)) || [], [[0, length]]);
        for (const [a, b] of Streets.subtract([[0, length]], repaired)) {
          emitSurfaceInterval(scene, g, r, proj, widthPx, surface, false, a, b, false,
            (run, start, end) => addRun(widthPx, color, run, false, null, false, start, end, surface));
        }
        // Keep the geometry as an occluder, but never leave the old scar or
        // missing gravel behind a restored surface's transparent edge.
        for (const [a, b] of repaired) {
          emitSurfaceInterval(scene, g, r, proj, widthPx, surface, false, a, b, true,
            (run, start, end) => addRun(widthPx, color, run, false, null, false, start, end, surface, true));
        }
        yield; continue;
      }
      const styles = !isRail && global.StreetVariants && global.Streets
        ? StreetVariants.lineStyles(entry, f, fi, i, mvtToM) : null;
      const cuts = scene.roadVariantSeams && styles ? variantSeams(line, mvtToM, styles) : [];
      for (const style of styles || [null]) {
        const sub = style ? Streets.subLineM(line, mvtToM, style.a, style.b) : line.map((p) => ({ x: p.x * mvtToM, y: p.y * mvtToM }));
        const variant = global.StreetVariants?.pavementVariantFor(f.tags, style?.variant);
        const hex = global.StreetVariants?.stoneColorFor(variant, false);
        const tint = hex ? parseInt(hex.slice(1), 16) : color;
        const pts = sub.map((p) => ({ x: originMx + p.x, y: originMy + p.y }));
        for (const part of homeRoadRuns(scene, pts)) {
          emitRuns(part.pts, proj, (run) => addRun(widthPx, part.home ? color : tint, run,
            isRail, part.home ? undefined : variant, PATH_CLASSES.has(f.tags?.class),
            !part.home && cuts.some(c => Math.abs(c.at - style?.a) < 1e-5),
            !part.home && cuts.some(c => Math.abs(c.at - style?.b) < 1e-5)));
        }

      }
      emitVariantSeams(scene, g, line, mvtToM, styles, originMx, originMy, widthPx, proj);
      // Repaired metres: coverage only. The composite erases the unrepaired
      // band (its faint stones and joint tint) beneath them, so a repair's
      // joints show the ground, not a translucent bed under the new stones.
      const repaired = g._pass && !isRail && styles && scene.save
        ? Streets.restoredList(scene.save, r.tileKey, Streets.lineKey(f, i), Streets.isWalkingPath(f.tags)) : null;
      for (const [a, b] of repaired || []) {
        const sub = Streets.subLineM(line, mvtToM, a, b);
        if (!sub || sub.length < 2) continue;
        const pts = sub.map((p) => ({ x: originMx + p.x, y: originMy + p.y }));
        emitRuns(pts, proj, (run) => addRun(widthPx, color, run, false, null, false,
          false, false, null, true));
      }
      yield;
    }

    yield* strokeBucketsSteps(g, runsByStyle, ALPHA);
    // Dress the railways as track, only where the target can draw decor.
    if (g.decorPath) for (const { run, widthPx } of railRuns) { emitRailDecor(scene, g, run, widthPx); yield; }
    keepOut(scene, g, baseCellIX, baseCellIY); yield;
    // Anchor the stone pattern to the world, so walking scrolls the texture
    // with the road rather than under it.
    if (g.texturePhase) g.texturePhase(projX(0), projY(0));
    // Upload the finished hidden canvas once, after every way is on it.
    if (g.commit) {
      if (g._pass) yield* commitBaseSteps(g._pass);
      else { g.commit(); yield; }
    }
  }

  // ── The restored metres ──────────────────────────────────────────────────
  // Same walk, but each line is asked what the player has REBUILT of it: an
  // interval list of metres from the save through Streets. Each interval
  // becomes its own exact sub-polyline, so a restored stretch ends where the
  // dwell ended rather than at the nearest vertex. Rail is skipped.
  function* rebuildRestoredSteps(scene, tiles, proj, baseCellIX, baseCellIY, g) {
    if (!g) return;
    if (g._pass && g !== scene._roadStageRestoredPass?.target)
      g._pass.occluders = scene._roadGeomTarget?._pass?.ops || [];
    g.clear(); yield;
    const { projX, projY } = proj;
    const S = (typeof Streets !== 'undefined') ? Streets : null;
    if (S && scene.save) {
      const runsByStyle = new Map();
      const addRun = (widthPx, color, run, variant, isPath, cutStart = false, cutEnd = false, surface = null) => {
        if (run.length < 2) return;
        const k = `${widthPx}|${color}|${variant || ''}|${!!isPath}|${cutStart}|${cutEnd}|${surface || ''}`;
        let bucket = runsByStyle.get(k);
        if (!bucket) { bucket = { widthPx, color, variant, isPath, surface, cap: (surface || scene.roadVariantSeams) && (cutStart || cutEnd) ? 'butt' : 'round', startRound: !cutStart, endRound: !cutEnd, runs: [] }; runsByStyle.set(k, bucket); }
        bucket.runs.push(run);
      };
      for (const r of transportLines(tiles)) {
        const { f, line, i, mvtToM, originMx, originMy, tileKey, entry, fi } = r;
        if (!RAIL_CLASSES.has((f.tags && f.tags.class) || '')) {
          const list = S.restoredList(scene.save, tileKey, S.lineKey(f, i), S.isWalkingPath(f.tags));
          if (list && list.length) {
            const widthPx = widthPxFor(scene, f.tags);
            const color = restoredColorFor(f.tags);
            const surface = global.RoadSurfaces?.familyFor(f.tags);
            if (surface) {
              const length = S.lineLengthM(line, mvtToM);
              for (const [a, b] of S.intersect(list, [[0, length]])) {
                emitSurfaceInterval(scene, g, r, proj, widthPx, surface, true, a, b, false,
                  (run, start, end) => addRun(widthPx, color, run, null, false, start, end, surface));
              }
              yield; continue;
            }
            const styles = global.StreetVariants ? StreetVariants.lineStyles(entry, f, fi, i, mvtToM) : [{ a: 0, b: Infinity }];
            const cuts = scene.roadVariantSeams ? variantSeams(line, mvtToM, styles) : [];
            for (const style of styles) for (const iv of S.intersect(list, [[style.a, style.b]])) {
              const variant = global.StreetVariants?.pavementVariantFor(f.tags, style.variant);
              const hex = global.StreetVariants?.stoneColorFor(variant);
              const tint = hex ? parseInt(hex.slice(1), 16) : color;
              const sub = S.subLineM(line, mvtToM, iv[0], iv[1]);
              if (!sub || sub.length < 2) continue;
              const pts = sub.map((p) => ({ x: originMx + p.x, y: originMy + p.y }));
              for (const part of homeRoadRuns(scene, pts)) {
                emitRuns(part.pts, proj, (run) => addRun(widthPx, part.home ? color : tint, run,
                  part.home ? undefined : variant, PATH_CLASSES.has(f.tags?.class),
                  !part.home && cuts.some(c => Math.abs(c.at - iv[0]) < 1e-5),
                  !part.home && cuts.some(c => Math.abs(c.at - iv[1]) < 1e-5)));
              }
            }
            emitVariantSeams(scene, g, line, mvtToM, styles, originMx, originMy, widthPx, proj, list);
          }
        }
        yield;
      }
      yield* strokeBucketsSteps(g, runsByStyle, RESTORED_ALPHA);
    }
    keepOut(scene, g, baseCellIX, baseCellIY); yield;
    if (g.texturePhase) g.texturePhase(projX(0), projY(0));
    if (g.commit) {
      if (g._pass) yield* commitRestoredSteps(g._pass);
      else { g.commit(); yield; }
    }
  }

  // A round cap/join for a stroked polyline that never paints ground the
  // stroke already covers. Only two shapes are MISSING from a butt-capped,
  // mitred `strokePath()`:
  //   • the half-disc beyond each END (its straight side sits on the butt
  //     edge, so it adds no overlap);
  //   • the WEDGE on the OUTER side of each interior bend. The INNER side is
  //     already covered by overlap inside Phaser's own strokePath.
  // Each cap/join comes back as one FAN — `[centre, ...arc points]`, for one
  // `g.fillPoints(fan, true)` — never a full circle, which would
  // double-composite its alpha (see the note above drawLive).
  //
  // Pure and exported so test/node/road_overlay.test.js can pin the geometry.
  function roundJoinFans(pts, r, arcSteps = 8) {
    const n = pts && pts.length;
    if (!(n >= 2) || !(r > 0)) return [];
    const dirOf = (a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
      return len > 1e-6 ? { x: dx / len, y: dy / len } : null;
    };
    const left = (d) => ({ x: -d.y, y: d.x });
    const fan = (cx, cy, a0, sweep) => {
      const steps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / arcSteps)));
      const out = [{ x: cx, y: cy }];
      for (let s = 0; s <= steps; s++) {
        const a = a0 + sweep * (s / steps);
        out.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      return out;
    };
    const dirs = [];
    for (let i = 0; i < n - 1; i++) dirs.push(dirOf(pts[i], pts[i + 1]));
    const out = [];
    // END CAPS: a half-disc bulging AWAY from the line, from one normal to the
    // other (π), through the line's own extended direction.
    const firstDir = dirs.find((d) => d);
    if (firstDir) {
      const n0 = left(firstDir);
      out.push(fan(pts[0].x, pts[0].y, Math.atan2(n0.y, n0.x), Math.PI));
    }
    const lastDir = [...dirs].reverse().find((d) => d);
    if (lastDir) {
      const nL = left(lastDir);
      out.push(fan(pts[n - 1].x, pts[n - 1].y, Math.atan2(-nL.y, -nL.x), Math.PI));
    }
    // INTERIOR JOINS: the turn's signed angle says which way the path bends
    // and by how much; the wedge sits on the side OPPOSITE the turn, swept by
    // that angle from that side's normal, which lands on the next segment's
    // normal by construction.
    for (let i = 1; i < n - 1; i++) {
      const dPrev = dirs[i - 1], dNext = dirs[i];
      if (!dPrev || !dNext) continue;
      const cross = dPrev.x * dNext.y - dPrev.y * dNext.x;
      const dot = dPrev.x * dNext.x + dPrev.y * dNext.y;
      const turn = Math.atan2(cross, dot);
      if (Math.abs(turn) < 1e-4) continue;   // colinear — nothing missing
      const sign = turn > 0 ? -1 : 1;
      const nPrev = left(dPrev);
      const ox = sign * nPrev.x, oy = sign * nPrev.y;
      out.push(fan(pts[i].x, pts[i].y, Math.atan2(oy, ox), turn));
    }
    return out;
  }

  // ── The live pass ────────────────────────────────────────────────────────
  // Everything the overlay draws that changes EVERY frame: the dwell preview
  // and the white shine down a freshly rebuilt stretch. Too costly for the
  // canvases, so a plain Phaser Graphics, cleared and re-stroked per frame
  // (usually 0–10 short runs).
  //
  // Seating: points go through scene.worldMetersToScreen (the camera-anchored
  // projection, so a peek drag carries the preview with the ground). The
  // Graphics sits INSIDE roadGeomContainer, which draw() moves by the sub-cell
  // scroll that worldMetersToScreen already accounts for, so the container's
  // offset is subtracted back out or the preview would run half a cell ahead.
  //
  // Phaser's Graphics has no lineCap/lineJoin control, so a stroked path alone
  // ends in a hard butt and notches every bend, unlike the round canvas bands
  // under it. A filled circle per vertex would double-composite its alpha on
  // the stroke (the same trap the canvas passes dodge), so roundJoinFans fills
  // only what a butt-capped, mitred stroke is MISSING.
  function drawLive(scene, runs) {
    const container = scene.roadGeomContainer;
    let g = scene.roadLiveGfx;
    if (!g) {
      if (!container || !scene.add || typeof scene.add.graphics !== 'function') return;
      g = scene.add.graphics();
      scene.roadLiveGfx = g;
      container.add(g);
      if (container.bringToTop) container.bringToTop(g);
    }
    g.clear();
    if (!runs || !runs.length || typeof scene.worldMetersToScreen !== 'function') return;
    const ox = container ? (container.x || 0) : 0;
    const oy = container ? (container.y || 0) : 0;
    for (const run of runs) {
      const pts = run && run.pts;
      if (!pts || pts.length < 2) continue;
      const color = run.colour == null ? restoredColorFor(run.tags) : run.colour;
      const alpha = run.alpha == null ? 1 : run.alpha;
      const widthPx = widthPxFor(scene, run.tags);
      g.lineStyle(widthPx, color, alpha);
      g.beginPath();
      const sx = [], sy = [];
      for (let i = 0; i < pts.length; i++) {
        const s = scene.worldMetersToScreen(pts[i].x, pts[i].y);
        const x = s.x - ox, y = s.y - oy;
        sx.push(x); sy.push(y);
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.strokePath();
      // ROUND CAPS + JOINS: only the ground the stroke MISSED (see above).
      const pt = [];
      for (let i = 0; i < sx.length; i++) pt.push({ x: sx[i], y: sy[i] });
      const fans = roundJoinFans(pt, widthPx / 2);
      if (fans.length) {
        g.fillStyle(color, alpha);
        for (const fan of fans) g.fillPoints(fan, true);
      }
    }
  }

  global.RoadOverlay = { primaryColor, labelInk, ALPHA, RESTORED_ALPHA, VARIANT_SHADE_ALPHA, variantSeams, homeRoadRuns, transportLines, lampSitesForTile, LAMP_DARK_CELLS, LAMP_SITE_R_CELLS, draw, invalidate, drawLive, colorFor, paintWeatherTile, paintCleanTile, paintPavementTile, paintRiftBorder, paintSurfaceDecor, cleanTile, CLEAN_TILE_PX, CLEAN_PATH_MORTAR_MUL,
                         roadMaterialFor, selectedRoadTile, prepareMaterials, LAMP_DRAW_CELLS, LAMP_FOOT_R_CELLS, LAMP_LIGHT_RISE_CELLS, LAMP_LIGHT_OFFSET_CELLS,
                         RESTORED_BLUR_PX, RESTORED_BLUR_FRAC, blurForWidth, softenEdge, paintSurfaceDecorSteps,
                         CLEAN_MORTAR_ALPHA, CLEAN_BEVEL_ALPHA, roundJoinFans,
                         ROAD_REBUILD_SLICE_MS, runRoadSlice, commitBaseSteps, commitRestoredSteps };
})(window);
