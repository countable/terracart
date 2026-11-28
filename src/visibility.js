// Current sight is separate from Fog's permanent exploration history.
// All positions are world metres; cell conversion always uses coords.js so
// latitude-dependent tile rows keep their own grid.
const Visibility = (() => {
  const CLEAR = 0, PARTIAL = 1, FULL = 2;
  const PARTIAL_DARKNESS = 0.5, FULL_DARKNESS = 1;
  // HEARING: a foe notices a body this close through partial cover (a bush,
  // a hedge, a tree — never a cave wall). Past it, partial cover hides fully.
  const HEAR_CELLS = 2;
  // A grid slot's low two bits are its cover (CLEAR / PARTIAL / FULL); this
  // bit marks a CONCEALING cell — a bush, a hedge, a mid-to-large tree — whose
  // occupant is hidden from every viewer that is not directly adjacent.
  const CONCEAL = 4;
  // A GRASS HIDE: a long-grass cell. It hides nothing from the PLAYER (the
  // grass is knee-high, so a snake lurking in one stays drawn), but a body
  // crouched in it is unseen by FOES outside that very cell — no hearing
  // exception (sightCover, grassHiddenFrom). A grass lurker (a snake's roster
  // row `ambush.hide` 'grass' — creature_ai.js lurkSpot) waits in one;
  // concealingCellNear reads this bit for that hide and CONCEAL for the
  // ordinary one.
  const GRASS_HIDE = 8;
  const HIDE_BITS = { cover: CONCEAL, grass: GRASS_HIDE };
  function grassHide(o) { return !!o && o.kind === 'wildplant' && o.crop === 'longgrass'; }
  const states = new WeakMap();
  const REFRESH_MS = 1000;
  function objectCover(o) {
    // Match the smallest rendered sapling, not the harvest size class: the
    // latter also calls stage-2 young timber trees "small". Legacy bush-size
    // timber records use that same sapling art; actual shrubs retain partial cover.
    if (o?.kind === 'tree') return treeArtFrame(o) === 1 ? CLEAR : PARTIAL;
    if (o?.kind === 'fruittree') return Crops.fruitTreeState(o).stage === 0 ? CLEAR : PARTIAL;
    if (o?.kind === 'mineralrock') return o.sightBlocking === true ? PARTIAL : CLEAR;
    if (ObstacleStep.profile(o)) return PARTIAL;
    return CLEAR;
  }
  // Does standing IN this object's cell hide a body? Bushes and hedges
  // (ObstacleStep's bush / hedge profiles) and any tree that gives cover at
  // all (past the sapling / seedling art) — not rocks, walls or rubble.
  function objectConceals(o) {
    if (!o || objectCover(o) !== PARTIAL) return false;
    if (o.kind === 'tree' || o.kind === 'fruittree') return true;
    const prof = ObstacleStep.profile(o);
    return prof === ObstacleStep.PROFILES.bush || !!prof?.cover;
  }
  function key(c) { return c.cellIX + '_' + c.cellIY; }
  // Cover lives in a dense typed array over the local blocker's bounding box:
  // a ray reads one slot per crossed cell, with no key strings or Map probes.
  const EMPTY = { x0: 0, y0: 0, w: 0, h: 0, data: new Uint8Array(0) };
  function coverAt(s, ix, iy) {
    const g = s.grid, x = ix - g.x0, y = iy - g.y0;
    return x >= 0 && y >= 0 && x < g.w && y < g.h ? g.data[y * g.w + x] & 3 : CLEAR;
  }
  function hideBitsAt(s, ix, iy) {
    const g = s.grid, x = ix - g.x0, y = iy - g.y0;
    return x >= 0 && y >= 0 && x < g.w && y < g.h ? g.data[y * g.w + x] & (CONCEAL | GRASS_HIDE) : 0;
  }
  function concealAt(s, ix, iy) { return (hideBitsAt(s, ix, iy) & CONCEAL) !== 0; }
  function ready(scene) {
    return !!(scene?.originPx && scene.startWorldM && scene.playerM && scene.mPerPx > 0 && scene.cellsPerTile > 0);
  }

  function state(scene) {
    let s = states.get(scene);
    if (!s) { s = { revision: 0, grid: EMPTY, rays: new Map() }; states.set(scene, s); }
    const frame = scene.game?.loop?.frame ?? scene.time?.now;
    const dug = scene.dugWallSet?.size || 0;
    const p = playerWorldM(scene);
    if (frame !== undefined && s.frame === frame && s.depth === scene.depth && s.dug === dug
        && s.px === p.x && s.py === p.y) return s;
    s.frame = frame;
    // Chunk queries inspect only the local sight/render region, never all the
    // objects in each loaded tile. The margin also covers off-screen enemies.
    const radius = Math.max(32, (scene.viewCells || 0) * 2) * scene.cellM;
    const pc = worldMetersToTileCell(scene, p.x, p.y);
    const entries = [], signature = [scene.depth, dug, pc.tx, pc.ty,
      Math.floor(p.x / scene.cellM), Math.floor(p.y / scene.cellM), scene.brokenRockSet?.size];
    for (const prop of ['chopped', 'picked', 'burnedObjects', 'burnedGround']) {
      const value = scene.save?.[prop]; signature.push(value, value?.length, value?.size);
    }
    for (let ty = pc.ty - 1; ty <= pc.ty + 1; ty++) {
      for (let tx = pc.tx - 1; tx <= pc.tx + 1; tx++) {
        const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
        if (!entry || (entry.depth != null && entry.depth !== (scene.depth || 0))) continue;
        entries.push(entry); signature.push(entry, entry.grid);
        for (const prop of ['objects', 'wildplants']) {
          const arr = entry[prop]; signature.push(arr, arr?.length, arr?.[arr.length-1]);
        }
      }
    }
    if (s.px !== p.x || s.py !== p.y) s.rays.clear();
    s.px = p.x; s.py = p.y;
    // The normal mutation paths also update save ledgers or array identity/
    // length. A bounded refresh catches slow in-place edits as well (a tree
    // growing out of sapling art); it rescans every loaded object near the
    // player, so it must stay rare on a still frame.
    const now = scene.time?.now ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (s.signature && signature.length === s.signature.length
        && signature.every((v,i) => v === s.signature[i]) && now - s.refreshed < REFRESH_MS) return s;
    s.signature = signature; s.refreshed = now;
    const cells = [], grids = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const sets = spentSets(scene, scene.save);
    const add = o => {
      const cover = objectCover(o), grass = grassHide(o) ? GRASS_HIDE : 0;
      if ((!cover && !grass) || Math.abs(o.x - p.x) > radius || Math.abs(o.y - p.y) > radius) return;
      if (isSpent(o, sets) || (o.kind === 'wildplant' && sets.picked.has(o.id))) return;
      if (typeof HiddenObjects !== 'undefined' && HiddenObjects.isHidden(scene.save, o)) return;
      const c = worldMetersToAbsCell(scene, o.x, o.y);
      cells.push(c.cellIX, c.cellIY, cover | (objectConceals(o) ? CONCEAL : 0) | grass);
      if (c.cellIX < minX) minX = c.cellIX; if (c.cellIX > maxX) maxX = c.cellIX;
      if (c.cellIY < minY) minY = c.cellIY; if (c.cellIY > maxY) maxY = c.cellIY;
    };
    for (const entry of entries) {
        grids.push(entry.grid);
        for (const prop of ['objects', 'wildplants']) {
          WorldGen.forEachItemInBox(entry, prop, p.x-radius, p.y-radius, p.x+radius, p.y+radius, add);
        }
    }
    let grid = EMPTY;
    if (cells.length) {
      const w = maxX - minX + 1, h = maxY - minY + 1, data = new Uint8Array(w * h);
      for (let i = 0; i < cells.length; i += 3) {
        const at = (cells[i + 1] - minY) * w + cells[i] - minX;
        const v = cells[i + 2];
        data[at] = Math.max(data[at] & 3, v & 3) | ((data[at] | v) & (CONCEAL | GRASS_HIDE));
      }
      grid = { x0: minX, y0: minY, w, h, data };
    }
    const old = s.grid;
    let changed = s.depth !== scene.depth || s.dug !== dug
      || grids.length !== s.grids?.length || grids.some((g, i) => g !== s.grids[i])
      || grid.x0 !== old.x0 || grid.y0 !== old.y0 || grid.w !== old.w || grid.h !== old.h;
    if (!changed) for (let i = 0; i < grid.data.length; i++) if (grid.data[i] !== old.data[i]) { changed = true; break; }
    if (changed) { s.revision++; s.rays.clear(); }
    s.grid = grid; s.depth = scene.depth; s.dug = dug; s.grids = grids;
    return s;
  }

  function trace(scene, s, ax, ay, bx, by) {
    if (![ax, ay, bx, by].every(Number.isFinite) || !(scene.cellM > 0)) return CLEAR;
    const ap = worldMetersToTilePx(scene, ax, ay), bp = worldMetersToTilePx(scene, bx, by);
    const aty = Math.floor(ap.y / WorldGen.TILE_PX), bty = Math.floor(bp.y / WorldGen.TILE_PX);
    if (!scene.cellsForRow || aty === bty) return uniformTrace(scene, s, ax, ay, bx, by, ap, bp, aty);
    const first = key(worldMetersToAbsCell(scene, ax, ay));
    const last = key(worldMetersToAbsCell(scene, bx, by));
    if (first === last) return CLEAR;
    const dx = bx - ax, dy = by - ay;
    let t = 0, cover = CLEAR;
    // Traverse exact cell boundaries rather than sampling a line: thin walls
    // cannot slip between samples. Re-evaluate row width at each crossing.
    for (let step = 0; step < 4096 && t < 1; step++) {
      const x = ax + dx * t, y = ay + dy * t;
      const c = worldMetersToAbsCell(scene, x, y), k = key(c);
      if (k === last) break; // The facing blocker itself remains visible.
      if (k !== first) {
        if (scene.depth !== 0 && scene.cellAt) {
          const terrain = scene.cellAt(x, y);
          if (terrain.loaded && terrain.type === 25) return FULL;
        }
        cover = Math.max(cover, coverAt(s, c.cellIX, c.cellIY));
        if (cover === FULL) return FULL;
      }
      const center = absCellCenterMeters(scene, c.cellIX, c.cellIY);
      const row = absRowOf(scene, c.cellIY);
      const half = rowCellPx(scene, row) * scene.mPerPx / 2;
      const nx = dx ? (center.x + Math.sign(dx) * half - ax) / dx : Infinity;
      const ny = dy ? (center.y + Math.sign(dy) * half - ay) / dy : Infinity;
      // A diagonal cannot see through the shared corner of two solid cells.
      // One wall alone still permits a grazing ray past its exposed corner.
      if (Number.isFinite(nx) && Math.abs(nx - ny) < 1e-10 && nx < 1) {
        const hitX = ax + dx * nx, hitY = ay + dy * nx;
        const epsilon = half * 1e-6;
        const solid = (sx, sy) => {
          const c = worldMetersToAbsCell(scene, sx, sy);
          if (coverAt(s, c.cellIX, c.cellIY) === FULL) return true;
          const terrain = scene.depth !== 0 && scene.cellAt?.(sx, sy);
          return !!(terrain?.loaded && terrain.type === 25);
        };
        if (solid(hitX + Math.sign(dx)*epsilon, hitY - Math.sign(dy)*epsilon)
            && solid(hitX - Math.sign(dx)*epsilon, hitY + Math.sign(dy)*epsilon)) return FULL;
      }
      t = Math.max(t + 1e-9, Math.min(nx, ny) + 1e-9);
    }
    return cover;
  }
  // Most rays stay inside one tile row. Integer DDA then needs no coordinate
  // objects per crossed cell; only seam-crossing rays use the general path.
  function uniformTrace(scene, s, ax, ay, bx, by, ap, bp, ty) {
    const scale = rowCells(scene, ty) / WorldGen.TILE_PX;
    const x0 = ap.x * scale, y0 = ap.y * scale, x1 = bp.x * scale, y1 = bp.y * scale;
    let ix = Math.floor(x0), iy = Math.floor(y0);
    const ex = Math.floor(x1), ey = Math.floor(y1), sx = Math.sign(x1-x0), sy = Math.sign(y1-y0);
    const firstX = ix, firstY = iy;
    const abs = worldMetersToAbsCell(scene, ax, ay), shiftX = abs.cellIX-ix, shiftY = abs.cellIY-iy;
    const dx = x1-x0, dy = y1-y0;
    const stepX = dx ? 1/Math.abs(dx) : Infinity, stepY = dy ? 1/Math.abs(dy) : Infinity;
    let tx = dx ? ((sx > 0 ? ix+1 : ix)-x0)/dx : Infinity;
    let tyHit = dy ? ((sy > 0 ? iy+1 : iy)-y0)/dy : Infinity;
    const cave = scene.depth !== 0 && scene.cellAt;
    const at = (x,y) => {
      let v = coverAt(s, x + shiftX, y + shiftY);
      if (cave) {
        const terrain = scene.cellAt(ax+(x+.5-x0)/scale*scene.mPerPx, ay+(y+.5-y0)/scale*scene.mPerPx);
        if (terrain.loaded && terrain.type === 25) v = FULL;
      }
      return v;
    };
    let cover = CLEAR;
    for (let steps = 0; steps < 4096 && (ix !== ex || iy !== ey); steps++) {
      if (ix !== firstX || iy !== firstY) {
        cover = Math.max(cover, at(ix,iy));
        if (cover === FULL) return FULL;
      }
      if (Math.abs(tx-tyHit) < 1e-10) {
        if (at(ix+sx,iy) === FULL && at(ix,iy+sy) === FULL) return FULL;
        ix += sx; iy += sy; tx += stepX; tyHit += stepY;
      } else if (tx < tyHit) { ix += sx; tx += stepX; }
      else { iy += sy; tyHit += stepY; }
    }
    return cover;
  }
  function coverBetween(scene, ax, ay, bx, by) { return ready(scene) ? trace(scene, state(scene), ax, ay, bx, by) : CLEAR; }
  // THE CONCEALING CELL: a body standing in a bush, a hedge or a grown tree
  // is behind PARTIAL cover to any viewer more than one cell away (Chebyshev
  // — the eight neighbours see in), whatever lies between them.
  function concealedFrom(scene, s, ax, ay, bx, by) {
    const b = worldMetersToAbsCell(scene, bx, by);
    if (!concealAt(s, b.cellIX, b.cellIY)) return false;
    const a = worldMetersToAbsCell(scene, ax, ay);
    const d = absCellDelta(scene, a.cellIX, a.cellIY, b.cellIX, b.cellIY);
    return Math.max(Math.abs(d.dx), Math.abs(d.dy)) > 1;
  }
  // THE GRASS HIDE: a body standing in long grass is hidden from every viewer
  // not standing in that same cell.
  function grassHiddenFrom(scene, s, ax, ay, bx, by) {
    const b = worldMetersToAbsCell(scene, bx, by);
    if (!(hideBitsAt(s, b.cellIX, b.cellIY) & GRASS_HIDE)) return false;
    const a = worldMetersToAbsCell(scene, ax, ay);
    const d = absCellDelta(scene, a.cellIX, a.cellIY, b.cellIX, b.cellIY);
    return d.dx !== 0 || d.dy !== 0;
  }
  // What a VIEWER at (ax, ay) sees of a body at (bx, by): the ray's cover
  // (coverBetween); FULL when the body crouches in long grass outside the
  // viewer's cell; else raised to PARTIAL when the body stands concealed. The
  // one sight question of the foes (Combat.seesTarget, the guards).
  function sightCover(scene, ax, ay, bx, by) {
    const cover = api.coverBetween(scene, ax, ay, bx, by);
    if (cover === FULL || !ready(scene)) return cover;
    const s = state(scene);
    if (grassHiddenFrom(scene, s, ax, ay, bx, by)) return FULL;
    if (cover !== CLEAR) return cover;
    return concealedFrom(scene, s, ax, ay, bx, by) ? PARTIAL : CLEAR;
  }
  function playerCover(scene, x, y) {
    if (!ready(scene)) return CLEAR;
    const s = state(scene), k = x + ',' + y;
    if (s.rays.has(k)) return s.rays.get(k);
    let result = trace(scene, s, s.px, s.py, x, y);
    if (result === CLEAR && concealedFrom(scene, s, s.px, s.py, x, y)) result = PARTIAL;
    // Dynamic creatures must not grow the retained field without bound.
    if (s.rays.size >= 8192) s.rays.clear();
    s.rays.set(k, result);
    return result;
  }
  // Any cover hides the ACTORS behind it from the player — creatures, peers,
  // coins, shots — with their labels, shadows and tap targets. SCENERY
  // (objects, plants, crops, traps, hazards) stays drawn and tappable in the
  // shadow so the player keeps their bearings; only FULL cover removes it.
  // The facing blocker itself stays visible (trace skips the last cell).
  // An actor standing IN a bush, a hedge or a grown tree is hidden too unless
  // the player stands next to it (concealedFrom). The X-RAY RING
  // (Gear.hasXRay) sees through all of that — only FULL cover still hides.
  function hidden(scene, x, y, scenery = false) {
    if (scene.save?.energy != null && Combat.playerDowned(scene.save.energy)) return false;
    const cover = playerCover(scene, x, y);
    if (scenery || (typeof Gear !== 'undefined' && Gear.hasXRay?.(scene.save))) return cover === FULL;
    return cover !== CLEAR;
  }
  // The nearest CONCEALING cell to (x, y) within `radiusCells` (a lurker's
  // hide — creature_ai.js lurkSpot), as its centre in world metres, or null.
  // Ties fall to `salt`'s hash so two lurkers spread over a hedge; `taken`
  // (abs-cell keys) is skipped. Reads the local grid, so it answers near the
  // player only — where creatures think at all. `hide` names the kind of
  // cell: 'cover' (the default — a concealing bush, hedge or tree) or
  // 'grass' (a long-grass cell, GRASS_HIDE — the snake's).
  function concealingCellNear(scene, x, y, radiusCells, salt = '', taken = null, hide = 'cover') {
    if (!ready(scene)) return null;
    const s = state(scene), c = worldMetersToAbsCell(scene, x, y);
    const r = Math.ceil(radiusCells), bit = HIDE_BITS[hide] || CONCEAL;
    let best = null, rank = Infinity;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > radiusCells * radiusCells) continue;
      const ix = c.cellIX + dx, iy = c.cellIY + dy;
      if (!(hideBitsAt(s, ix, iy) & bit) || taken?.has(ix + '_' + iy)) continue;
      const score = d2 + (fnv1a(salt + ':' + ix + '_' + iy) % 1000) / 2000;
      if (score < rank) { rank = score; best = { ix, iy }; }
    }
    if (!best) return null;
    const m = absCellCenterMeters(scene, best.ix, best.iy);
    return { x: m.x, y: m.y, key: best.ix + '_' + best.iy };
  }
  function invalidate(scene) {
    const s = states.get(scene);
    if (s) { s.frame = undefined; s.signature = null; s.rays.clear(); s.revision++; }
  }
  const api = { CLEAR, PARTIAL, FULL, HEAR_CELLS, PARTIAL_DARKNESS, FULL_DARKNESS,
    objectCover, objectConceals, grassHide, coverBetween, sightCover, playerCover, hidden, concealingCellNear,
    revision: scene => ready(scene) ? state(scene).revision : 0, invalidate };
  return api;
})();
