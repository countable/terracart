// ─────────────────────────────────────────────────────────────────────────
// Streets — the arithmetic behind STREET RESTORATION.
//
// The road band itself is what the player restores. A street is dilapidated
// by default; wherever a stretch of it has sat inside the lit reach
// CONTINUOUSLY for the dwell, that stretch turns to clean cobble, forever.
// "A stretch" is exact: a pair of arclengths in METRES along one line of one
// OSM way, never a cell, never a whole way.
//
// WHY METRES ALONG A LINE, NOT CELLS. The band is drawn as a stroked
// polyline at its true carriageway width; the terrain grid under-reports it
// (see the road rule in CLAUDE.md), so "which cells are road" can never say
// what the player actually sees restored. Arclength intervals are the same
// coordinate the overlay strokes in, so what lights is exactly what was in
// reach — and two halves of the same way restored on two different walks
// join into one run with no seam.
//
// A "STREET PIECE" IS ONE LINE OF ONE FEATURE, never the feature. About a
// quarter of the transportation features on a real tile are merged
// multi-lines (one had 42 disconnected lines over 6.8 km), so keying on the
// feature id alone would weld unrelated streets into one row. `lineKey`
// therefore hashes the LINE — its class, its two ends and its vertex count —
// beside the feature id.
//
// ONLY THE TILE SQUARE COUNTS. MVT geometry runs past [0, extent] into the
// tile's buffer, and the same metres come back inside the NEIGHBOUR tile's
// copy of the way. Restoring or paying for buffer metres would double-count
// every way that crosses a tile edge, so `tileSpans` clips to the square and
// the caller intersects with it.
//
// THE LAMPS ride on the same coordinate. A restored street lights its own
// way: one glowing cobble every `lampSpacingM()` metres of it, placed by
// `lampsAlong` and lit when `covers` says its metre is restored. Nothing
// about a lamp is stored — see the note above lampsAlong. Its own constant
// (LAMP_SPACING_M, 33⅓ m), rather than
// Trail.GOAL_STEP_M itself: most OSM ways are cut at every intersection, and
// tying the "gets a lamp at all" floor to a 200 m rung left ordinary
// suburban blocks (routinely under 100 m) dark however much of the town was
// actually restored. See the note above LAMP_SPACING_M. ACROSS the way it
// stands just outside the vector boundary, `lampOffsetM` off the centreline,
// with no grid cell assigned to the lamp.
//
// Pure arithmetic on purpose — no Phaser, no DOM, no scene — which is what
// lets test/node/streets.test.js pin the real shipping maths rather than a
// copy of it. Interval lists are ALWAYS sorted, merged and non-overlapping
// `[[a,b],[c,d],…]`; the save keeps the same list FLATTENED, `[a,b,c,d,…]`.
// ─────────────────────────────────────────────────────────────────────────
(function (root) {
  'use strict';

  // Slack for float arithmetic, in metres. An interval shorter than this is
  // not a stretch of street, it is rounding noise from a grid traversal — so
  // it is dropped — and two intervals closer than this are touching and merge.
  // A tenth of a nanometre: far below anything the projection can draw, far
  // above the error a few dozen hypot()s accumulate.
  const EPS = 1e-9;

  // ── Keys ────────────────────────────────────────────────────────────────
  // 32-bit FNV-1a, hex, zero-padded to 8 — util.js' fnv1a with this module's
  // formatting on top, not a second implementation of it. Stable forever: the
  // save is keyed on it, so a restored street must hash the same next week and
  // next year.
  const hashHex = (str) => fnv1a(str).toString(16).padStart(8, '0');

  // The save key for ONE line of one transportation feature.
  //
  // `lineIdx` picks the line and nothing else — two features whose lines are
  // identical geometry at different indices key the same, which is the point:
  // the same way rasterized into two tiles must restore as one street. The id
  // is carried in the clear so a key is readable in a save dump; the hash is
  // what tells the feature's lines apart.
  //
  // Memoised per feature (a WeakMap, so it goes with the tile): every input
  // is fixed for the life of a parsed feature, and the road overlay asks for
  // every line's key on every rebuild — the hash was ~1 ms of the repaint
  // that follows a restore.
  const _lineKeyMemo = new WeakMap();
  function lineKey(feature, lineIdx) {
    if (feature && typeof feature === 'object') {
      let keys = _lineKeyMemo.get(feature);
      if (!keys) _lineKeyMemo.set(feature, keys = []);
      const i = lineIdx | 0;
      return keys[i] || (keys[i] = lineKeyOf(feature, i));
    }
    return lineKeyOf(feature, lineIdx);
  }
  function lineKeyOf(feature, lineIdx) {
    const f = feature || {};
    const line = (f.geom && f.geom[lineIdx | 0]) || [];
    const n = line.length;
    const cls = (f.tags && f.tags.class != null) ? String(f.tags.class) : '';
    const a = n ? line[0] : { x: 0, y: 0 };
    const z = n ? line[n - 1] : { x: 0, y: 0 };
    const sig = `${cls}|${a.x},${a.y}|${z.x},${z.y}|${n}`;
    return `${f.id != null ? f.id : 0}:${hashHex(sig)}`;
  }

  // The tile-local MVT bounds of one line. Decoded feature geometry is fixed
  // for the life of a tile entry, so walking its vertices again on every
  // reach-cell change only turns city density into frame time. The WeakMap
  // follows the decoded feature: a rebuilt tile supplies new feature objects
  // and therefore derives fresh bounds without an epoch or a stale side map.
  const _lineBoundsMemo = new WeakMap();
  function lineBounds(feature, lineIdx) {
    if (feature && typeof feature === 'object') {
      let bounds = _lineBoundsMemo.get(feature);
      if (!bounds) _lineBoundsMemo.set(feature, bounds = []);
      const i = lineIdx | 0;
      if (bounds[i] !== undefined) return bounds[i];
      return (bounds[i] = lineBoundsOf(feature, i));
    }
    return lineBoundsOf(feature, lineIdx);
  }
  function lineBoundsOf(feature, lineIdx) {
    const line = (feature && feature.geom && feature.geom[lineIdx | 0]) || [];
    if (!line.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const v of line) {
      if (v.x < x0) x0 = v.x;
      if (v.x > x1) x1 = v.x;
      if (v.y < y0) y0 = v.y;
      if (v.y > y1) y1 = v.y;
    }
    return { x0, y0, x1, y1 };
  }

  // ── Geometry along a line ───────────────────────────────────────────────
  // Every function here takes MVT integer vertices and `mvtToM`
  // (= tileEdgeM / layer.extent) and answers in TILE-LOCAL METRES.

  function segLenM(line, i, mvtToM) {
    return Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y) * mvtToM;
  }

  function lineLengthM(line, mvtToM) {
    if (!line || line.length < 2) return 0;
    let s = 0;
    for (let i = 1; i < line.length; i++) s += segLenM(line, i, mvtToM);
    return s;
  }

  // A point on segment `i` at fraction `u` along it, pushed `off` metres
  // SQUARE to that segment — positive to its LEFT (world y runs down, so the
  // left-hand normal of (dx, dy) is (dy, -dx)). A doubled vertex has no
  // direction to be beside, so it keeps the point itself rather than
  // dividing by zero.
  function atSegM(line, mvtToM, i, u, off) {
    const a = line[i - 1], b = line[i];
    const x = (a.x + (b.x - a.x) * u) * mvtToM;
    const y = (a.y + (b.y - a.y) * u) * mvtToM;
    if (!off) return { x, y };
    const dx = (b.x - a.x) * mvtToM, dy = (b.y - a.y) * mvtToM;
    const len = Math.hypot(dx, dy);
    if (!(len > 0)) return { x, y };
    return { x: x + (dy / len) * off, y: y - (dx / len) * off };
  }

  // The point at arclength `s`, clamped to the line's ends. Null for a line
  // with no vertices at all — there is no point to give, and a caller that
  // gets {x:0,y:0} instead would silently stroke to the tile's corner.
  //
  // `offM` steps that point sideways off the centreline, square to the way's
  // own direction there (positive = the left-hand verge). ONE resolver for
  // "on the way" and "beside the way": a lamp on the verge walks the same
  // polyline, in the same basis, as the band it stands next to, so it follows
  // every bend the band takes instead of being nudged by a second one. It
  // defaults to 0 — the centreline exactly — so every caller that wants the
  // way itself (the shine, the blast, the preview) is untouched.
  function pointAtM(line, mvtToM, s, offM) {
    if (!line || !line.length) return null;
    const off = Number.isFinite(offM) ? offM : 0;
    if (line.length === 1) return { x: line[0].x * mvtToM, y: line[0].y * mvtToM };
    let want = Number.isFinite(s) ? s : 0;
    if (want < 0) want = 0;
    let acc = 0;
    for (let i = 1; i < line.length; i++) {
      const seg = segLenM(line, i, mvtToM);
      if (want <= acc + seg) return atSegM(line, mvtToM, i, seg > 0 ? (want - acc) / seg : 0, off);
      acc += seg;
    }
    return atSegM(line, mvtToM, line.length - 1, 1, off);
  }

  // The exact sub-polyline between two arclengths, in tile-local metres:
  // interpolated endpoints with every interior vertex kept, so a restored run
  // follows the street's real bends instead of cutting the corner.
  //
  // An EMPTY range gives an EMPTY list — not a doubled point. A zero-length
  // run is nothing to stroke, and returning two identical points would draw a
  // round-cap dot on a street the player never restored.
  function subLineM(line, mvtToM, s0, s1) {
    if (!line || line.length < 2) return [];
    const len = lineLengthM(line, mvtToM);
    let a = Number.isFinite(s0) ? s0 : 0;
    let b = Number.isFinite(s1) ? s1 : 0;
    if (a < 0) a = 0; if (a > len) a = len;
    if (b < 0) b = 0; if (b > len) b = len;
    if (!(b - a > 0)) return [];
    const pts = [pointAtM(line, mvtToM, a)];
    let acc = 0;
    for (let i = 1; i < line.length; i++) {
      acc += segLenM(line, i, mvtToM);
      if (acc > a && acc < b) pts.push({ x: line[i].x * mvtToM, y: line[i].y * mvtToM });
    }
    pts.push(pointAtM(line, mvtToM, b));
    return pts;
  }

  // The arclength that lies INSIDE the tile square [0,extent]×[0,extent].
  //
  // Liang-Barsky per segment (the square is convex, so a segment enters and
  // leaves it at most once) — but a LINE may leave and re-enter, so the spans
  // are merged and every one of them is returned. Touching counts: a way
  // running exactly along the tile edge belongs to the tile.
  function tileSpans(line, mvtToM, extent) {
    const ext = extent > 0 ? extent : 4096;
    if (!line || line.length < 2) return [];
    const out = [];
    let s = 0;
    for (let i = 1; i < line.length; i++) {
      const x0 = line[i - 1].x, y0 = line[i - 1].y;
      const dx = line[i].x - x0, dy = line[i].y - y0;
      const seg = segLenM(line, i, mvtToM);
      if (!(seg > 0)) continue;
      let t0 = 0, t1 = 1, ok = true;
      const clip = (p, q) => {
        if (p === 0) return q >= 0;
        const r = q / p;
        if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
        else { if (r < t0) return false; if (r < t1) t1 = r; }
        return true;
      };
      ok = clip(-dx, x0) && clip(dx, ext - x0) && clip(-dy, y0) && clip(dy, ext - y0);
      if (ok && t1 > t0) out.push([s + t0 * seg, s + t1 * seg]);
      s += seg;
    }
    return mergeIntervals(out);
  }

  // The arclength whose CELL is in reach.
  //
  // Exact grid traversal (the same DDA worldgen's accumulateLineSpan walks),
  // NOT sampling: each segment is split at every cell boundary it crosses and
  // each piece is charged to the cell it actually lies in. Sampling at a fixed
  // step would either miss a cell the street clips the corner of or restore
  // metres either side of one it only grazes — and what restores has to be
  // exactly what the lit reach area covers.
  //
  // `inReach(cellIX, cellIY)` takes TILE-LOCAL cell indices.
  function reachIntervals(line, mvtToM, cellM, inReach) {
    if (!line || line.length < 2 || !(cellM > 0) || typeof inReach !== 'function') return [];
    const k = mvtToM / cellM;              // MVT units → cells
    const out = [];
    let s = 0;
    for (let i = 1; i < line.length; i++) {
      const x0 = line[i - 1].x * k, y0 = line[i - 1].y * k;
      const x1 = line[i].x * k, y1 = line[i].y * k;
      const dx = x1 - x0, dy = y1 - y0;
      const lenCells = Math.hypot(dx, dy);
      if (!(lenCells > 0)) continue;
      const lenM = lenCells * cellM;
      let ix = Math.floor(x0), iy = Math.floor(y0);
      const ex = Math.floor(x1), ey = Math.floor(y1);
      const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1;
      const tDeltaX = dx !== 0 ? 1 / Math.abs(dx) : Infinity;
      const tDeltaY = dy !== 0 ? 1 / Math.abs(dy) : Infinity;
      let tMaxX = dx !== 0 ? ((dx > 0 ? (ix + 1 - x0) : (x0 - ix)) / Math.abs(dx)) : Infinity;
      let tMaxY = dy !== 0 ? ((dy > 0 ? (iy + 1 - y0) : (y0 - iy)) / Math.abs(dy)) : Infinity;
      let t = 0;
      // Bounded: a segment can only cross so many cells, and the +2 covers the
      // final partial cell plus any float wobble right on a boundary.
      const guard = Math.abs(ex - ix) + Math.abs(ey - iy) + 2;
      for (let n = 0; n <= guard; n++) {
        const tNext = Math.min(tMaxX, tMaxY, 1);
        if (tNext > t && inReach(ix, iy)) out.push([s + t * lenM, s + tNext * lenM]);
        if (tNext >= 1) break;
        t = tNext;
        if (tMaxX < tMaxY) { ix += stepX; tMaxX += tDeltaX; }
        else { iy += stepY; tMaxY += tDeltaY; }
      }
      s += lenM;
    }
    return mergeIntervals(out);
  }

  // ── TAP REPAIR: one section at a time ───────────────────────────────────
  // Without the Engineer's Ring (Gear.roadAutoRepair) a street mends only
  // where the player TAPS it, TAP_SECTION_M of it per tap. Sections are a
  // fixed ladder along the line's own arclength — [0,100), [100,200), … —
  // so the same tap point always names the same section, on every device,
  // and two taps on one stretch never double-pay (restore() pays only the
  // metres that were not already restored). The last section is whatever
  // the line has left; the caller clips it to the tile square.
  const TAP_SECTION_M = 100;
  function sectionAt(lenM, s) {
    if (!(lenM > 0) || !Number.isFinite(s)) return null;
    const at = Math.max(0, Math.min(lenM, s));
    let a = Math.floor(at / TAP_SECTION_M) * TAP_SECTION_M;
    if (a >= lenM) a = Math.max(0, a - TAP_SECTION_M);   // a tap on the very end
    return [a, Math.min(lenM, a + TAP_SECTION_M)];
  }

  // The closest point of `line` to the tile-local metre point (px, py):
  // its arclength `s` and distance `d`, both in metres. Null for a line with
  // fewer than two vertices.
  function projectOnLine(line, mvtToM, px, py) {
    if (!line || line.length < 2) return null;
    let best = null, acc = 0;
    for (let i = 1; i < line.length; i++) {
      const ax = line[i - 1].x * mvtToM, ay = line[i - 1].y * mvtToM;
      const dx = line[i].x * mvtToM - ax, dy = line[i].y * mvtToM - ay;
      const len2 = dx * dx + dy * dy, len = Math.sqrt(len2);
      const u = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const d = Math.hypot(px - ax - u * dx, py - ay - u * dy);
      if (!best || d < best.d) best = { s: acc + u * len, d };
      acc += len;
    }
    return best;
  }

  // ── The LAMPS ───────────────────────────────────────────────────────────
  // A restored street LIGHTS ITS OWN WAY: one glowing cobble every
  // lampSpacingM() metres of it. streets.js says where the stones stand,
  // road_overlay.js paints one, lighting.js's `cobble` row is the light it
  // actually throws and app.js places both.
  //
  // GENERATED, NEVER STORED — the traps rule, one file over. Where a lamp
  // stands is a pure function of the way's geometry, and whether it is LIT is
  // whether its own metre is in that line's restored list. So a lamp comes on
  // as the stretch under it comes back, a tile rebuilt under the player lights
  // the same stones again, and nothing new reaches the save. (This is also
  // why it is NOT a per-cell road state: the cobbles that were keyed per cell
  // until Sep 2026 counted one thing and drew another.)
  //
  // Lamp density is independent of the restoration ladder: ordinary roads
  // target 1.5× the former density so restored blocks carry visible light.
  const LAMP_SPACING_M = 50 / 1.5;
  function lampSpacingM() {
    return LAMP_SPACING_M;
  }

  // The arclengths of one line's lamps, in metres from its start.
  //
  // SPREAD ALONG THE LINE, NOT STAMPED FROM ITS START. OSM splits a street
  // wherever a tag changes, so lamps at s = 200, 400, … would leave every way
  // shorter than the spacing — most of a suburb — with no lamp at all, and
  // would bunch two stones either side of a split.
  // Each line instead gets the whole number of intervals NEAREST its own
  // length, spread evenly with a half interval at each end: a 300 m street
  // gets two lamps 150 m apart, a 1 km one five 200 m apart, and any way at
  // least half a spacing long gets one at its midpoint. Anything shorter gets
  // none — that floor is what keeps a dense block of service roads and
  // driveways from reading as a lit car park.
  //
  // The first and last are a HALF interval in, so a lamp never lands on a
  // junction (which is where OSM ends its lines) and two lamps either side of
  // a split sit a full spacing apart, as if the way had never been cut.
  //
  // `minLenM` (optional) raises that floor above half a step: a WALKING PATH
  // lays its lamps at LAMP_PATH_SPACING_M but keeps its short-crossing floor
  // (LAMP_PATH_MIN_LEN_M) — see lampLayFor.
  function lampsAlong(line, mvtToM, spacingM, minLenM) {
    const step = (spacingM > 0) ? spacingM : lampSpacingM();
    const len = lineLengthM(line, mvtToM);
    if (!(len > 0) || !(step > 0)) return [];
    if (minLenM > 0 && len < minLenM) return [];
    const n = Math.round(len / step);
    if (n < 1) return [];
    const gap = len / n;
    const out = [];
    for (let i = 0; i < n; i++) out.push((i + 0.5) * gap);
    return out;
  }

  // ── WALKING PATHS: denser lamps ────────────────────────────────────────
  // A restored footway / path / cycleway / pedestrian way (the classes
  // WorldGen.classifyLine calls T.PATH — WorldGen.PATH_CLASSES, one table)
  // stands its lamps LAMP_PATH_SPACING_DIV times closer than a street, so
  // re-walking a path pays more per km (lampCredit pays one spacing per lamp).
  // Paths retain a 50 m minimum length independently of lamp density.
  // Lowering the floor with the spacing would light every
  // pavement crossing and garden stub (OSM draws a crossing as a footway a
  // carriageway wide) — a reward standing in the road.
  const LAMP_PATH_SPACING_DIV = 2;
  const LAMP_PATH_SPACING_M = LAMP_SPACING_M / LAMP_PATH_SPACING_DIV;
  const LAMP_PATH_MIN_LEN_M = 50;
  function isWalkingPath(tags) {
    const WG = root.WorldGen;
    const c = (tags && tags.class) || '';
    return !!(WG && WG.PATH_CLASSES && WG.PATH_CLASSES.has(c));
  }
  // { spacingM, minLenM } for one line: a variant's own spacing (Lantern Row,
  // handed in) wins, else a walking path's, else the street's.
  function lampLayFor(tags, variantSpacingM) {
    if (variantSpacingM > 0) return { spacingM: variantSpacingM, minLenM: 0 };
    if (isWalkingPath(tags)) return { spacingM: LAMP_PATH_SPACING_M, minLenM: LAMP_PATH_MIN_LEN_M };
    return { spacingM: LAMP_SPACING_M, minLenM: 0 };
  }

  // ── LIVING LAMPS: a lamp remembers being visited ─────────────────────────
  // A lit lamp's brightness is a function of ONE stored number: when the
  // player's feet last came into its range (save.lampVisits[id], ms). A visit
  // flares it to LAMP_BRIGHT_PEAK of its row's base; it then fades linearly to
  // LAMP_DIM_FLOOR over LAMP_FADE_MS, then goes out. No record = unlit —
  // the default, which is why a record older than the fade is PRUNED
  // (pruneLampVisits): it says nothing the absence doesn't. The save stays a
  // DELTA (what the player did to a generated thing, keyed by the lamp's
  // position-derived id) and is bounded (LAMP_VISITS_MAX, oldest dropped).
  //
  // Brightness is QUANTISED to LAMP_BRIGHT_STEPS over the dim..peak range, so
  // the lightmap's frameKey moves once per step (~90 min of fade), never
  // every frame.
  //
  // THE CREDIT (lampCredit): a visit pays restore-ladder metres = the lamp's
  // own spacing (the gap it was laid with; a path lamp its street-equivalent,
  // lampCreditM) x how DIM it had got,
  // min(1, elapsed / LAMP_FADE_MS), x LAMP_CREDIT_SHARE. A lamp unseen for a
  // day pays three quarters of its spacing (Sep 2026: a whole spacing made
  // re-lighting pay as well as the first restore), and standing by one pays
  // nothing, so no lamp pays more than that per fade.
  const LAMP_CREDIT_SHARE = 0.75;
  const LAMP_DIM_FLOOR = 0.5;
  const LAMP_BRIGHT_PEAK = 1.5;
  const LAMP_FADE_MS = 24 * 3600 * 1000;
  const LAMP_BRIGHT_STEPS = 16;
  const LAMP_VISITS_MAX = 2000;
  // How often app.js's lamp list re-reads the fade (its memo bucket). A step
  // of LAMP_BRIGHT_STEPS is LAMP_FADE_MS / 16 = 90 min, so a minute's lag on
  // a step is invisible; the quantised value is what the lightmap keys on.
  const LAMP_REFRESH_MS = 60 * 1000;

  function lampFade(lastMs, now) {
    if (!Number.isFinite(lastMs)) return 1;
    return Math.max(0, Math.min(1, (now - lastMs) / LAMP_FADE_MS));
  }
  function quantBrightness(b) {
    const span = LAMP_BRIGHT_PEAK - LAMP_DIM_FLOOR;
    const t = Math.max(0, Math.min(1, (b - LAMP_DIM_FLOOR) / span));
    return LAMP_DIM_FLOOR + Math.round(t * LAMP_BRIGHT_STEPS) / LAMP_BRIGHT_STEPS * span;
  }
  // The lamp's gain on its row's base light, quantised. `lastMs` undefined =
  // never visited (or pruned) = unlit.
  function lampIsLit(lastMs, now) {
    return Number.isFinite(lastMs) && now - lastMs < LAMP_FADE_MS;
  }
  function lampBrightness(lastMs, now) {
    if (!lampIsLit(lastMs, now)) return 0;
    const f = lampFade(lastMs, now);
    return quantBrightness(LAMP_BRIGHT_PEAK - (LAMP_BRIGHT_PEAK - LAMP_DIM_FLOOR) * f);
  }
  // The metres ONE lamp stands for on the ladder: the gap it was laid at —
  // except on a WALKING PATH, where a lamp stands in for the street gap it
  // halves (x LAMP_PATH_SPACING_DIV). Twice the lamps at the street's price
  // each is what makes re-walking a path pay MORE per km (2 km a km after a
  // full day, a street 1 km) rather than the same km cut finer.
  function lampCreditM(gapM, isPath) {
    if (!(gapM > 0)) return 0;
    return isPath ? gapM * LAMP_PATH_SPACING_DIV : gapM;
  }
  function lampCredit(spacingM, lastMs, now) {
    if (!(spacingM > 0)) return 0;
    return spacingM * LAMP_CREDIT_SHARE * lampFade(lastMs, now);
  }
  function lampVisitAt(save, id) {
    const v = save && save.lampVisits;
    const t = v ? v[id] : undefined;
    return Number.isFinite(t) ? t : undefined;
  }
  // Drop every record the fade has run out on, then the oldest past the cap.
  function pruneLampVisits(save, now) {
    const v = save && save.lampVisits;
    if (!v || typeof v !== 'object') return;
    for (const id of Object.keys(v)) {
      const t = v[id];
      if (!Number.isFinite(t) || now - t >= LAMP_FADE_MS) delete v[id];
    }
    const ids = Object.keys(v);
    if (ids.length > LAMP_VISITS_MAX) {
      ids.sort((a, b) => v[a] - v[b]);
      for (let i = 0; i < ids.length - LAMP_VISITS_MAX; i++) delete v[ids[i]];
    }
  }
  // Record a visit and return the metres it earned (0 when `credit` is false:
  // a lamp lit by the restore itself, whose metres the sweep already paid).
  function visitLamp(save, lamp, now, credit) {
    if (!save || !lamp || !lamp.id) return 0;
    const perLamp = lamp.creditM != null ? lamp.creditM : lamp.spacingM;
    const earned = credit === false ? 0 : lampCredit(perLamp, lampVisitAt(save, lamp.id), now);
    if (!save.lampVisits || typeof save.lampVisits !== 'object') save.lampVisits = {};
    save.lampVisits[lamp.id] = now;
    pruneLampVisits(save, now);
    return earned;
  }

  // ── ACROSS the way: THE VERGE ───────────────────────────────────────────
  // Posts stand a small distance beyond the drawn road edge.
  const LAMP_EDGE_CLEARANCE_M = 0.5;
  function lampOffsetM(widthM) {
    return widthM > 0 ? widthM / 2 + LAMP_EDGE_CLEARANCE_M : 0;
  }

  // Is the arclength `s` inside one of `list`'s intervals? The lamp test:
  // `covers(restoredList(…), s)` is what lights a stone, and
  // `covers(tileSpans(…), s)` is what keeps the tile that OWNS a lamp from
  // drawing it twice with its neighbour (MVT geometry runs into the buffer,
  // where the same way comes back in the next tile's copy — the tile-square
  // rule at the top of this file).
  //
  // EPS-tolerant at both ends, like every other test here: a lamp exactly on
  // the metre a dwell restored to is lit, not a float away from it.
  function covers(list, s) {
    if (!list || !list.length || !Number.isFinite(s)) return false;
    for (const iv of list) {
      if (!iv) continue;
      const a = +iv[0], b = +iv[1];
      if (s >= a - EPS && s <= b + EPS) return true;
    }
    return false;
  }

  // ── Interval algebra ────────────────────────────────────────────────────
  // Every list that leaves this module is sorted, merged and non-overlapping,
  // so the callers never have to ask whether theirs is.

  function mergeIntervals(list) {
    if (!list || !list.length) return [];
    const src = [];
    for (const iv of list) {
      if (!iv) continue;
      const a = +iv[0], b = +iv[1];
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (!(b - a > EPS)) continue;          // empty or inverted — not a stretch
      src.push([a, b]);
    }
    if (!src.length) return [];
    src.sort((p, q) => p[0] - q[0]);
    const out = [src[0]];
    for (let i = 1; i < src.length; i++) {
      const cur = out[out.length - 1], nx = src[i];
      if (nx[0] <= cur[1] + EPS) { if (nx[1] > cur[1]) cur[1] = nx[1]; }
      else out.push(nx);
    }
    return out;
  }

  function intersect(a, b) {
    const A = mergeIntervals(a), B = mergeIntervals(b);
    const out = [];
    let i = 0, j = 0;
    while (i < A.length && j < B.length) {
      const lo = Math.max(A[i][0], B[j][0]);
      const hi = Math.min(A[i][1], B[j][1]);
      if (hi - lo > EPS) out.push([lo, hi]);
      if (A[i][1] < B[j][1]) i++; else j++;
    }
    return mergeIntervals(out);
  }

  function subtract(a, b) {
    const A = mergeIntervals(a), B = mergeIntervals(b);
    if (!B.length) return A;
    const out = [];
    for (const iv of A) {
      let lo = iv[0];
      const hi = iv[1];
      for (const cut of B) {
        if (cut[1] <= lo) continue;
        if (cut[0] >= hi) break;
        if (cut[0] - lo > EPS) out.push([lo, cut[0]]);
        if (cut[1] > lo) lo = cut[1];
        if (lo >= hi) break;
      }
      if (hi - lo > EPS) out.push([lo, hi]);
    }
    return mergeIntervals(out);
  }

  function union(a, b) {
    return mergeIntervals([].concat(a || [], b || []));
  }

  function totalM(list) {
    let s = 0;
    for (const iv of (list || [])) {
      if (!iv) continue;
      const d = (+iv[1]) - (+iv[0]);
      if (Number.isFinite(d) && d > 0) s += d;
    }
    return s;
  }

  // ── Save form ───────────────────────────────────────────────────────────
  // Flat pairs, because a save is JSON and `[a,b,c,d]` is half the bytes of
  // `[[a,b],[c,d]]` for the same numbers — and a walked city keeps one of
  // these per line of every way the player has ever stood beside.
  function flatten(list) {
    const out = [];
    for (const iv of mergeIntervals(list)) { out.push(iv[0], iv[1]); }
    return out;
  }

  function unflatten(flat) {
    if (!flat || !flat.length) return [];
    const out = [];
    for (let i = 0; i + 1 < flat.length; i += 2) out.push([+flat[i], +flat[i + 1]]);
    return mergeIntervals(out);
  }

  // ── The dwell ───────────────────────────────────────────────────────────
  // A stretch is RIPE when it has been in reach for EVERY INSTANT of the last
  // dwellMs. Sight only changes when the player's reach cell or radius does,
  // so the caller pushes a SNAPSHOT per line whenever that happens and asks
  // what is ripe every frame — the thing being waited on is the clock, not
  // the player.
  //
  // A snapshot's intervals hold from its own instant until the next snapshot
  // replaces them. So the window [now-dwell, now] is covered by every
  // snapshot inside it PLUS the one that was current when it opened (the
  // newest at or before now-dwell), and what has been in sight throughout is
  // the INTERSECTION of all of them. With no snapshot that old, the line has
  // simply not been watched long enough — the answer is [], never a guess.
  //
  // A line that LEAVES reach starts over: an empty snapshot drops the key's
  // whole history rather than recording a gap, because a history whose
  // boundary entry is empty would intersect to nothing forever.
  function createSight() {
    const hist = new Map();   // key → [{ t, iv }, …] oldest first

    function snapshot(now, key, intervals) {
      const iv = mergeIntervals(intervals);
      if (!iv.length) { hist.delete(key); return; }
      const rows = hist.get(key);
      if (rows) rows.push({ t: now, iv });
      else hist.set(key, [{ t: now, iv }]);
    }

    function ripe(now, dwellMs, key) {
      const rows = hist.get(key);
      if (!rows || !rows.length) return [];
      const cut = now - dwellMs;
      let bi = -1;
      for (let i = rows.length - 1; i >= 0; i--) { if (rows[i].t <= cut) { bi = i; break; } }
      if (bi < 0) return [];                   // not in sight long enough
      if (bi > 0) rows.splice(0, bi);          // prune, keeping the boundary entry
      let acc = rows[0].iv;
      for (let i = 1; i < rows.length; i++) {
        acc = intersect(acc, rows[i].iv);
        if (!acc.length) break;
      }
      return acc.map((iv) => [iv[0], iv[1]]);
    }

    function ripeAll(now, dwellMs) {
      const out = [];
      for (const key of [...hist.keys()]) {
        const iv = ripe(now, dwellMs, key);
        if (iv.length) out.push({ key, intervals: iv });
      }
      return out;
    }

    return {
      snapshot, ripe, ripeAll,
      drop: (key) => { hist.delete(key); },
      clear: () => { hist.clear(); },
      keys: () => [...hist.keys()],
    };
  }

  // ── What has been restored ──────────────────────────────────────────────
  // save.streets = { "<z/tx/ty>": { "<lineKey>": [s0,s1, s0,s1, …] } }
  // save.streetsEpoch = n   ← bumped by any restore that actually added metres

  // A WALKING PATH (isWalkingPath) is never dilapidated: it is drawn mended
  // from the start, owes no repair and earns no restore metres, and its lamps
  // light when the player walks by (scene_streets.js _visitStreetLamps).
  // `pre` (the caller's isWalkingPath answer for the line, or a lamp's
  // `path`) answers the whole line as restored — a finite span, because
  // mergeIntervals and subLineM drop or clamp an infinite one.
  const WHOLE_LINE_M = 1e9;
  function restoredList(save, tileKey, key, pre) {
    if (pre) return [[0, WHOLE_LINE_M]];
    const tile = save && save.streets && save.streets[tileKey];
    return tile ? unflatten(tile[key]) : [];
  }

  // Union `intervals` into the save and report what was NEW. `addedM` is the
  // metres the player just earned — never the metres they walked past for the
  // second time — so the ladder can be banked straight off it.
  function restore(save, tileKey, key, intervals) {
    if (!save) return { addedM: 0, newly: [] };
    const prev = restoredList(save, tileKey, key);
    const add = mergeIntervals(intervals);
    const newly = subtract(add, prev);
    if (!newly.length) {
      // Nothing gained, so nothing is touched — no epoch bump, and the
      // overlay's rebuild key is unchanged, so the frame does not repaint.
      // The one thing worth doing is sweeping up an entry that stores no
      // metres at all (a hand-edited save, or a half-written row): an empty
      // row is weight in every future save write and answers nothing.
      const tile0 = save.streets && save.streets[tileKey];
      if (tile0 && Object.prototype.hasOwnProperty.call(tile0, key) && !prev.length) {
        delete tile0[key];
        if (!Object.keys(tile0).length) delete save.streets[tileKey];
      }
      return { addedM: 0, newly: [] };
    }
    if (!save.streets || typeof save.streets !== 'object') save.streets = {};
    let tile = save.streets[tileKey];
    if (!tile || typeof tile !== 'object') { tile = {}; save.streets[tileKey] = tile; }
    tile[key] = flatten(union(prev, newly));
    save.streetsEpoch = (save.streetsEpoch | 0) + 1;
    return { addedM: totalM(newly), newly };
  }

  // A cheap integer that changes whenever restore() added anything — the
  // overlay folds it into its rebuild key, so a restored stretch repaints on
  // the next frame and nothing repaints on the frames between.
  function epoch(save) {
    return save ? (save.streetsEpoch | 0) : 0;
  }

  // ── A stretch, in WORLD metres ───────────────────────────────────────────
  // Both take the per-line `meta` the scene's scan builds — { line, mvtToM,
  // tx, ty, tileEdgeM } — and answer in ABSOLUTE world metres, i.e. the
  // tile-local geometry above shifted by the tile's own origin. They were two
  // scene methods in app.js and touched nothing on the scene: the shift is
  // this module's own arithmetic (tx * tileEdgeM), so a caller that wants a
  // restored run drawn, previewed or sparked asks here.

  // The exact sub-polyline between two arclengths. Null when there is nothing
  // to stroke.
  function runPtsWorld(meta, s0, s1) {
    const sub = subLineM(meta.line, meta.mvtToM, s0, s1);
    if (!sub || sub.length < 2) return null;
    const ox = meta.tx * meta.tileEdgeM, oy = meta.ty * meta.tileEdgeM;
    return sub.map((q) => ({ x: ox + q.x, y: oy + q.y }));
  }

  // A single point at arclength `s` — where the blast goes off and where the
  // counter hangs.
  function pointAtWorld(meta, s) {
    const q = pointAtM(meta.line, meta.mvtToM, s);
    if (!q) return null;
    return { x: meta.tx * meta.tileEdgeM + q.x, y: meta.ty * meta.tileEdgeM + q.y };
  }

  root.Streets = {
    EPS,
    lineKey, lineBounds, lineLengthM, pointAtM, subLineM, tileSpans, reachIntervals,
    TAP_SECTION_M, sectionAt, projectOnLine,
    runPtsWorld, pointAtWorld,
    LAMP_SPACING_M, LAMP_EDGE_CLEARANCE_M, lampSpacingM, lampsAlong, lampOffsetM, covers,
    LAMP_PATH_SPACING_DIV, LAMP_PATH_SPACING_M, LAMP_PATH_MIN_LEN_M, isWalkingPath, lampLayFor,
    LAMP_DIM_FLOOR, LAMP_BRIGHT_PEAK, LAMP_FADE_MS, LAMP_BRIGHT_STEPS, LAMP_VISITS_MAX, LAMP_REFRESH_MS,
    LAMP_CREDIT_SHARE, lampFade, quantBrightness, lampIsLit, lampBrightness, lampCreditM, lampCredit,
    lampVisitAt, pruneLampVisits, visitLamp,
    mergeIntervals, intersect, subtract, union, totalM, flatten, unflatten,
    createSight, restoredList, restore, epoch,
  };
})(typeof window !== 'undefined' ? window : globalThis);
