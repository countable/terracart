// Original OSM road geometry overlay. Fixed MD/LG art is owned by RoadSurfaces;
// themed small roads/paths tile the 6 shipped ROAD-* materials directly.
//
// Depends on:
//   scene fields (read-only): roadGeomGfx, roadRestoredGfx (headless only),
//     roadGeomContainer, save, startWorldM, playerM, cellM,
//     cellsPerTile / cellsForRow (coords.js), depth,
//     viewCenterX/Y, viewLeft, viewTop, viewSize
//   worldgen.js — WorldGen.tileCache, WorldGen.Z, WorldGen.roadOverlayWidthM,
//                 WorldGen.PATH_CLASSES, WorldGen.tileKey,
//                 WorldGen.T / WorldGen.isBuildingTerrain (keep-out)
//   coords.js — overlayFrame / overlayProjection / overlayPaintFrame /
//               retainedOverlayOffset / claimOverlayRebuild / timedOverlayRebuild
//   streets.js — Streets.lineKey / restoredList / subLineM / epoch (optional)
//   sprite_layout.js — SpriteLayout.CELL_PX
//   app.js consts — CELL_PX
(function (global) {
  const PATH_COLOR = 0x948b75;
  const ROAD_COLOR = 0x89867c;
  const ALPHA = 0.62;    // worn roads stay legible; missing stones carry the decay
  const VARIANT_SHADE_ALPHA = 0.08; // effective opacity beneath Small-road/path cobbles
  const MVT_EXTENT = 4096;

  const PATH_CLASSES = WorldGen.PATH_CLASSES;
  const RAIL_CLASSES = new Set(['rail', 'transit']);
  const RAIL_COLOR = 0x838a8c;

  // ── Train tracks ─────────────────────────────────────────────────────────
  const RAIL_GAUGE_M = 1.8;
  const TIE_LEN_M = 2.8;
  const TIE_SPACING_M = 2.2;
  const TIE_W_PX = 2;
  const RAIL_W_PX = 1.5;
  const TIE_COLOR = 0x463526;
  const RAIL_STEEL = 0xb9c2cd;

  // Offset a polyline sideways by `off` px (+ = left of travel) with capped miters.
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
      if (sl < 1e-6) { ox = b.x; oy = b.y; }
      else {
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
    let next = tieStep / 2;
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

  const WATER_T = WorldGen.T.WATER;

  function widthPxFor(scene, tags) {
    const m = WorldGen.roadOverlayWidthM(tags || {});
    return Math.max(1, (m / scene.cellM) * CELL_PX);
  }

  function lcg(seed) {
    return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  }

  // ── Rail ballast gravel & rough edge fringe ──────────────────────────────
  const STONE_TILE_PX = SpriteLayout.CELL_PX;
  const STONE_COLS = 4, STONE_ROWS = 4;
  const STONE_GROUT_ALPHA = 0.05;
  const STONE_EDGE_ALPHA = 0.10;
  const STONE_FACE_ALPHA_MIN = 0.03;
  const STONE_FACE_ALPHA_MAX = 0.07;
  const EDGE_FRINGE_PX = 6;
  const EDGE_NOISE_COVERAGE = 0.45;

  let edgeNoiseCanvas;
  function edgeNoiseTile() {
    if (edgeNoiseCanvas !== undefined) return edgeNoiseCanvas;
    edgeNoiseCanvas = null;
    if (typeof document === 'undefined') return edgeNoiseCanvas;
    const c = document.createElement('canvas');
    c.width = c.height = STONE_TILE_PX;
    const cx = c.getContext('2d');
    if (!cx) return edgeNoiseCanvas;
    const rnd = lcg(0x9e3779b9);
    cx.fillStyle = '#000';
    for (let by = 0; by < STONE_TILE_PX; by += 2) {
      for (let bx = 0; bx < STONE_TILE_PX; bx += 2) {
        if (rnd() < EDGE_NOISE_COVERAGE) cx.fillRect(bx, by, 2, 2);
      }
    }
    for (let i = 0; i < 48; i++) {
      cx.fillRect(Math.floor(rnd() * STONE_TILE_PX), Math.floor(rnd() * STONE_TILE_PX), 1, 1);
    }
    return (edgeNoiseCanvas = c);
  }

  let stoneCanvas;
  function stoneTile() {
    if (stoneCanvas !== undefined) return stoneCanvas;
    stoneCanvas = null;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = c.height = STONE_TILE_PX;
    const cx = c.getContext('2d');
    if (!cx) return null;
    const rnd = lcg(0x2f6b4a);
    cx.fillStyle = `rgba(0,0,0,${STONE_GROUT_ALPHA})`;
    cx.fillRect(0, 0, STONE_TILE_PX, STONE_TILE_PX);
    cx.lineWidth = 1;
    const cellW = STONE_TILE_PX / STONE_COLS, cellH = STONE_TILE_PX / STONE_ROWS;
    for (let row = 0; row < STONE_ROWS; row++) {
      for (let col = 0; col < STONE_COLS; col++) {
        const px = col * cellW + cellW / 2 + (rnd() - 0.5) * cellW * 0.3;
        const py = row * cellH + cellH / 2 + (rnd() - 0.5) * cellH * 0.3;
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
        const faceAlpha = STONE_FACE_ALPHA_MIN + rnd() * (STONE_FACE_ALPHA_MAX - STONE_FACE_ALPHA_MIN);
        cx.fillStyle = `rgba(255,255,255,${faceAlpha})`;
        cx.fill();
        cx.strokeStyle = `rgba(0,0,0,${STONE_EDGE_ALPHA})`;
        cx.stroke();
      }
    }
    return (stoneCanvas = c);
  }

  // ── Restored constants ───────────────────────────────────────────────────
  const RESTORED_ALPHA = 0.92;
  const RESTORED_ROAD_COLOR = 0x929087;
  const RESTORED_PATH_COLOR = 0x9b8e77;
  const RESTORED_TEX_KEY = 'roadgeom_restored';
  const restoredColorFor = (tags) =>
    (PATH_CLASSES.has((tags && tags.class) || '') ? RESTORED_PATH_COLOR : RESTORED_ROAD_COLOR);

  // Burned Row hazard cracks: broad orange heat and narrow yellow core.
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

  // ── 6 shipped ROAD-* materials & theme colours ───────────────────────────
  const ROAD_MATERIALS = {
    suppressed: 'ROAD-natural',
    lantern: 'ROAD-warm', golden: 'ROAD-warm', golden_path: 'ROAD-warm', orchard: 'ROAD-warm', promenade: 'ROAD-warm',
    hedgerow: 'ROAD-moss', overgrown: 'ROAD-moss', greenway: 'ROAD-moss', thorny: 'ROAD-moss', grassy_lane: 'ROAD-moss', old_growth_path: 'ROAD-moss',
    toadstool: 'ROAD-mauve', spider_path: 'ROAD-mauve', confusion_path: 'ROAD-mauve', haunted_forest_path: 'ROAD-mauve',
    burned: 'ROAD-charcoal', fire_path: 'ROAD-charcoal',
    slime_trail: 'ROAD-marsh', poison_path: 'ROAD-marsh', paralysis_path: 'ROAD-marsh',
  };
  function roadMaterialFor(variant) {
    return ROAD_MATERIALS[variant] || 'ROAD-natural';
  }

  const ROAD_THEME_COLORS = {
    plain: '#899397',
    suppressed: '#647f79',
    hedgerow: '#a29b82',
    overgrown: '#7c8265',
    orchard: '#b29a76',
    pilgrim: '#b1ad96',
    lantern: '#ad8862',
    burned: '#493a35',
    barricade: '#94856c',
    toadstool: '#a27d70',
    promenade: '#bdb39b',
    greenway: '#8b947a',
    parkpath: '#a49b83',
    golden: '#b99d59',
    snare: '#8c8274',
    thorny: '#a08d65',
    goblin_gang: '#8c7762',
    golden_path: '#b99d59',
    slime_trail: '#7e9270',
    spider_path: '#8c8793',
    poison_path: '#9ba268',
    fire_path: '#9b705c',
    paralysis_path: '#b3a16a',
    confusion_path: '#99829b',
    berry: '#968788',
    berry_trail: '#968788',
    pottery: '#b08a73',
    trade: '#a39178',
    rocky_path: '#9b9b91',
    grassy_lane: '#92a087',
    old_growth_path: '#777c68',
    haunted_forest_path: '#5a5766',
    way_of_variety: '#a89d86',
    causeway: '#8c9c96',
  };

  function primaryColor(variant) {
    const color = ROAD_THEME_COLORS[variant];
    return color ? parseInt(color.slice(1), 16) : null;
  }

  function themeColor(id, restored, color = ROAD_THEME_COLORS[id] || ROAD_THEME_COLORS.plain) {
    const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    if (id === 'burned' || id === 'pottery') return rgb;
    const light = .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
    return rgb.map(channel => light + (channel - light) * (restored ? 1.15 : .70));
  }

  // Street-name label ink derived from the surface ('surface:md', 'surface:lg',
  // 'suppressed', or a street variant id).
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

  // Approved sparse study: stable stone positions, open ground, denser repairs.
  // The study's 16×16 layout is drawn at 9px pitch (COBBLE_PX, 144px repeat;
  // +1px wider than the old 8px grid so small roads fit 3 whole cobbles and
  // every road/path width is an integer multiple of COBBLE_PX). The ROAD-*
  // material is only the stone FACE; the wrecked state shows its decay as
  // missing stones (a third survive, 40% of formal setts), repairs fill every
  // slot at the same positions, growing each stone about its centre.
  const COBBLE_PX = WorldGen.COBBLE_PX || 9;
  const SPARSE_SCALE = COBBLE_PX / 12;
  const REPAIRED_STONE_GROWTH = 1.15, REPAIRED_FORMAL_H = COBBLE_PX - 1;
  const WRECKED_KEEP = 0.32, WRECKED_FORMAL_KEEP = 0.40;
  function sparseRoadTile(source, restored, formal = false) {
    const S = SPARSE_SCALE, size = 16 * COBBLE_PX, spacing = COBBLE_PX;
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
      // Formal lanes use equal setts in straight staggered courses.
      const x = col * spacing + (row % 2) * spacing / 2 + (formal ? 0 : jitterX);
      const y = row * spacing + (formal ? 0 : jitterY);
      const grow = restored ? REPAIRED_STONE_GROWTH : 1;
      const w = formal ? COBBLE_PX - 1 : randomW * grow;
      const h = formal ? (restored ? REPAIRED_FORMAL_H : COBBLE_PX - 2) : randomH * grow;
      const cut = formal ? .5 : randomCut;
      if (!restored && keep > (formal ? WRECKED_FORMAL_KEEP : WRECKED_KEEP)) continue;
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

  // The stone-face material, cut into the sparse layout (Burned Row stays a
  // solid charcoal surface; Hedged Lane uses formal setts).
  const baseRoadCanvases = {};
  function baseRoadTile(variant, restored) {
    if (typeof drawSelectedMaterial !== 'function' || typeof document === 'undefined') return null;
    const id = roadMaterialFor(variant);
    const key = id + ':' + !!restored + (variant === 'suppressed' ? ':rift' : '')
      + (variant === 'burned' ? ':solid' : variant === 'hedgerow' ? ':formal' : ':sparse');
    if (baseRoadCanvases[key]) return baseRoadCanvases[key];
    const tile = document.createElement('canvas');
    tile.width = tile.height = STONE_TILE_PX;
    const cx = tile.getContext('2d');
    if (!cx) return null;
    const source = document.createElement('canvas');
    source.width = source.height = 16;
    const sx = source.getContext('2d');
    if (!sx) return null;
    if (id === 'ROAD-warm') {
      // Orchard Lane and its shared family use quiet, solid sandstone faces.
      sx.fillStyle = '#aa9271'; sx.fillRect(0, 0, 16, 16);
    } else if (!drawSelectedMaterial(sx, 16, id)) return null;
    cx.imageSmoothingEnabled = false;
    for (let y = 0; y < STONE_TILE_PX; y += 16)
      for (let x = 0; x < STONE_TILE_PX; x += 16) cx.drawImage(source, x, y);
    if (variant === 'suppressed') {
      cx.fillStyle = 'rgba(69,115,108,.24)'; cx.fillRect(0, 0, STONE_TILE_PX, STONE_TILE_PX);
    }
    if (!restored) {
      cx.fillStyle = 'rgba(31,29,26,.10)'; cx.fillRect(0, 0, STONE_TILE_PX, STONE_TILE_PX);
    }
    if (id === 'ROAD-charcoal') paintEmbers(cx, STONE_TILE_PX, '#ff6a20');
    return (baseRoadCanvases[key] = variant === 'burned' ? tile
      : sparseRoadTile(tile, restored, variant === 'hedgerow'));
  }

  // Mixed-stone themes: each cobble of the sparse layout takes one of these
  // approved theme colours (its primary colour still tints the joints).
  const ROAD_THEME_MIXES = {
    // Main clay colours sampled from the two shipping clay_pot frames.
    pottery: ['#bf6f4a', '#c29c67'],
    way_of_variety: ['rocky_path', 'pottery', 'grassy_lane', 'toadstool', 'haunted_forest_path', 'golden', 'berry']
      .map(id => ROAD_THEME_COLORS[id]),
  };
  function stoneLuminance(data) {
    let count = 0, total = 0, squared = 0;
    for (let i = 0; i < data.length; i += 4) {
      // Ignore transparent joints and partial-alpha edge shadows.
      if (data[i + 3] !== 255) continue;
      const light = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
      count++; total += light; squared += light * light;
    }
    const mean = count ? total / count : 0;
    return { mean, spread: count ? Math.sqrt(Math.max(0, squared / count - mean * mean)) : 0 };
  }
  // A base tile's pixels and stone luminance, read back once per material
  // bake (prepareMaterials, when the atlas installs) — never on a cell rebuild.
  let basePixelCache = new Map();
  function basePixels(base) {
    let read = basePixelCache.get(base);
    if (!read) {
      const data = base.getContext('2d').getImageData(0, 0, base.width, base.height).data;
      basePixelCache.set(base, read = { data, luminance: stoneLuminance(data) });
    }
    return read;
  }
  function recolorRoadTile(variant, restored) {
    const base = baseRoadTile(variant, restored);
    if (variant === 'burned' || !base) return base;
    const c = document.createElement('canvas');
    c.width = base.width; c.height = base.height;
    const g = c.getContext('2d');
    const read = basePixels(base), reference = baseRoadTile('promenade', restored);
    const pixels = g.createImageData(c.width, c.height), data = pixels.data;
    data.set(read.data);
    const source = read.luminance, contrast = basePixels(reference).luminance;
    const target = themeColor(variant, restored);
    // A mixed theme picks each stone's colour off its sparse-layout slot.
    const mix = ROAD_THEME_MIXES[variant]?.map(color => themeColor(variant, restored, color));
    const spacing = COBBLE_PX;
    const stoneTarget = i => {
      const px = (i >> 2) % c.width, py = Math.floor((i >> 2) / c.width);
      const row = Math.round(py / spacing), col = Math.round((px - (row % 2) * spacing / 2) / spacing);
      const slot = ((row % 16 + 16) % 16) * 16 + ((col % 16 + 16) % 16);
      return mix[(Math.imul(slot + 1, 2654435761) >>> 0) % mix.length];
    };
    // Keep the stone texture; match its tonal spread to the approved Promenade.
    const scale = (source.spread > 0 ? contrast.spread / source.spread : 1) * (variant === 'hedgerow' ? .45 : 1);
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const light = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
      const delta = (light - source.mean) * scale + (restored ? 8 : 0), stone = mix ? stoneTarget(i) : target;
      for (let ch = 0; ch < 3; ch++) data[i + ch] = Math.max(0, Math.min(255, stone[ch] + delta));
    }
    g.putImageData(pixels, 0, 0);
    // Wrecked joints carry the faint variant tint (compensating for the base
    // pass alpha); restored joints show bare ground. Rift keeps a solid bed.
    if (variant === 'suppressed' || !restored) {
      g.save();
      g.globalCompositeOperation = 'destination-over';
      g.globalAlpha = variant === 'suppressed' ? 1 : VARIANT_SHADE_ALPHA / ALPHA;
      g.fillStyle = variant === 'suppressed'
        ? global.StreetVariants?.pavementFor(variant)?.weathered || ROAD_THEME_COLORS.suppressed
        : ROAD_THEME_COLORS[variant];
      g.fillRect(0, 0, c.width, c.height);
      g.restore();
    }
    return c;
  }
  const selectedRoadCanvases = {};
  function selectedRoadTile(variant, restored) {
    variant = Object.prototype.hasOwnProperty.call(ROAD_THEME_COLORS, variant) ? variant : 'plain';
    const key = `${variant}:${!!restored}`;
    if (selectedRoadCanvases[key]) return selectedRoadCanvases[key];
    const tile = recolorRoadTile(variant, restored);
    // Assets can become ready after the first request; never cache a miss.
    if (tile) selectedRoadCanvases[key] = tile;
    return tile;
  }

  // Bake every palette when the source atlas installs, before any cell
  // rebuild, so walking never triggers a pixel read.
  function prepareMaterials() {
    for (const cache of [baseRoadCanvases, selectedRoadCanvases])
      for (const key of Object.keys(cache)) delete cache[key];
    basePixelCache = new Map();
    for (const variant of Object.keys(ROAD_THEME_COLORS)) {
      selectedRoadTile(variant, false);
      selectedRoadTile(variant, true);
    }
    basePixelCache = new Map();
  }

  function paintPavementTile(cx, size, isPath, restored, variant) {
    const selected = selectedRoadTile(variant, restored);
    if (selected) {
      cx.imageSmoothingEnabled = false;
      cx.fillStyle = cx.createPattern(selected, 'repeat');
      cx.fillRect(0, 0, size, size);
      return;
    }
    const palette = global.StreetVariants?.pavementFor(variant);
    const color = palette?.[restored ? 'restored' : 'weathered']
      || cssOf(restored ? (isPath ? RESTORED_PATH_COLOR : RESTORED_ROAD_COLOR) : (isPath ? PATH_COLOR : ROAD_COLOR));
    cx.fillStyle = color;
    cx.fillRect(0, 0, size, size);
    if (variant === 'burned') paintEmbers(cx, size, palette?.accent || '#ff6a20');
  }

  // ── Street lamp sites ────────────────────────────────────────────────────
  const LAMP_DRAW_CELLS = 2.4;
  const LAMP_FOOT_R_CELLS = LAMP_DRAW_CELLS * 0.085;
  const LAMP_DARK_CELLS = { road: 0.64, path: 0.584 };
  const LAMP_SITE_R_CELLS = Math.max(LAMP_FOOT_R_CELLS,
    LAMP_DARK_CELLS.road / 2, LAMP_DARK_CELLS.path / 2);
  const LAMP_LIGHT_RISE_CELLS = 0.6;
  const LAMP_LIGHT_OFFSET_CELLS = 0.45;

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
            const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / binM));
            const pad = width / 2 + footRM + 0.5;
            for (let j = 0; j < steps; j++) {
              const x0 = a.x + (b.x - a.x) * j / steps, x1 = a.x + (b.x - a.x) * (j + 1) / steps;
              const y0 = a.y + (b.y - a.y) * j / steps, y1 = a.y + (b.y - a.y) * (j + 1) / steps;
              for (let y = Math.floor((Math.min(y0, y1) - pad) / binM); y <= Math.floor((Math.max(y0, y1) + pad) / binM); y++) {
                for (let x = Math.floor((Math.min(x0, x1) - pad) / binM); x <= Math.floor((Math.max(x0, x1) + pad) / binM); x++) {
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
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
    return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
  }

  function thinLampSites(candidates, entry, ox, oy, cellM, footRM) {
    if (!candidates.length) return [];
    const binM = cellM * 2, roads = lampRoadIndex(entry, binM, footRM);
    const accepted = new Map(), kept = new Set();
    const priority = [...candidates].sort((a, b) => b.width - a.width || a.lamp.id.localeCompare(b.lamp.id));
    for (const candidate of priority) {
      const { lamp, width, centre } = candidate, x = lamp.x - ox, y = lamp.y - oy;
      const nearby = roads.get(`${Math.floor(x / binM)},${Math.floor(y / binM)}`) || [];
      let blocked = false;
      for (const segment of nearby) {
        if (segment.key === lamp.lineKey) continue;
        const dx = segment.b.x - segment.a.x, dy = segment.b.y - segment.a.y;
        const len = Math.hypot(dx, dy);
        const parallel = len > 0 && Math.abs(dx * (x - centre.x) + dy * (y - centre.y)) / len < 0.01;
        if (Math.abs(segment.width - width) < 0.01 && parallel
            && lampSegmentDistance(centre.x, centre.y, segment.a, segment.b) < 0.01) continue;
        if (lampSegmentDistance(x, y, segment.a, segment.b) < segment.width / 2 + footRM + 0.5) { blocked = true; break; }
      }
      if (blocked) continue;
      const ix = Math.floor(x / cellM), iy = Math.floor(y / cellM);
      for (let by = iy - 1; by <= iy + 1 && !blocked; by++) for (let bx = ix - 1; bx <= ix + 1; bx++) {
        for (const other of accepted.get(`${bx},${by}`) || []) {
          if (other.lineKey !== lamp.lineKey && Math.hypot(other.x - lamp.x, other.y - lamp.y) < cellM) { blocked = true; break; }
        }
      }
      if (blocked) continue;
      const bucket = `${ix},${iy}`;
      if (!accepted.has(bucket)) accepted.set(bucket, []);
      accepted.get(bucket).push(lamp); kept.add(lamp);
    }
    return candidates.filter(candidate => kept.has(candidate.lamp)).map(candidate => candidate.lamp);
  }

  function lampSitesForTile(tx, ty, entry) {
    const out = [];
    const tileEdgeM = entry.tileEdgeM;
    if (typeof Streets === 'undefined' || !entry.layers || !(tileEdgeM > 0)) return out;
    const ox = tx * tileEdgeM, oy = ty * tileEdgeM;
    const tileKey = WorldGen.tileKey(tx, ty);
    const cellM = (entry.cellsPerEdge > 0) ? tileEdgeM / entry.cellsPerEdge : WorldGen.CELL_M;
    const footRM = LAMP_SITE_R_CELLS * cellM;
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
        if (f.type !== 2 || !f.geom) continue;
        const cls = (f.tags && f.tags.class) || '';
        if (cls === 'rail' || cls === 'transit') continue;
        if (WorldGen.isParkingAisle(f.tags)) continue;
        const tier = WorldGen.classifyLine ? WorldGen.classifyLine('transportation', f.tags || {}) : null;
        const suppressed = tier === WorldGen.T.ROAD_MD || tier === WorldGen.T.ROAD_LG;
        if (!suppressed && tier !== WorldGen.T.PATH && tier !== WorldGen.T.ROAD) continue;
        const offM = Streets.lampOffsetM(WorldGen.roadOverlayWidthM(f.tags || {}));
        for (let i = 0; i < f.geom.length; i++) {
          const line = f.geom[i];
          if (!line || line.length < 2) continue;
          const rec = lineRecs.get(`${fi}:${i}`) || null;
          const baseLay = Streets.lampLayFor(f.tags || {},
            (rec && rec.variant === 'lantern') ? StreetVariants.lampSpacingFor('lantern') : 0);
          const spans = Streets.tileSpans(line, mvtToM, extent);
          if (!spans.length) continue;
          const lineKey = Streets.lineKey(f, i);
          const path = Streets.isWalkingPath(f.tags || {});
          const styles = hasVariants ? StreetVariants.lineStyles(entry, f, fi, i, mvtToM)
            : [{ a: 0, b: Streets.lineLengthM(line, mvtToM), variant: null }];
          for (const style of styles) {
            const lay = {
              ...baseLay,
              spacingM: suppressed
                ? Streets.lampLayFor(f.tags || {}).spacingM * (hasVariants ? StreetVariants.SUPPRESSED_STYLE.lampSpacingMul : 2)
                : hasVariants ? StreetVariants.lampSpacingFor(style.variant, Streets.lampLayFor(f.tags || {}).spacingM)
                : baseLay.spacingM,
            };
            const part = Streets.subLineM(line, mvtToM, style.a, style.b);
            const at = Streets.lampsAlong(part, 1, lay.spacingM, lay.minLenM);
            if (!at.length) continue;
            const spacingM = (style.b - style.a) / at.length;
            const glow = (hasVariants && StreetVariants.lampGlowFor({ variant: style.variant, size: suppressed ? 'major' : style.size, tags: rec?.tags || f.tags })) || UI_LAMP_GLOW;
            for (const offset of at) {
              const sM = style.a + offset;
              if (!Streets.covers(spans, sM)) continue;
              const q = Streets.pointAtM(line, mvtToM, sM, offM);
              if (!q) continue;
              const zoneGlow = !suppressed && typeof ZoneVariants !== 'undefined'
                ? ZoneVariants.lampGlowAt(entry, Math.floor(q.x / cellM), Math.floor(q.y / cellM)) : null;
              const lamp = {
                tileKey, lineKey, tier, suppressed,
                _streetArt: !suppressed && typeof StreetLights !== 'undefined' ? StreetLights.forVariant(style.variant) : null,
                glow: zoneGlow || glow, s: sM, x: ox + q.x, y: oy + q.y, spacingM, path,
                id: `lamp_${tileKey}|${lineKey}@${Math.round(sM)}`,
              };
              out.push({ lamp, width: WorldGen.roadOverlayWidthM(f.tags || {}),
                centre: Streets.pointAtM(line, mvtToM, sM, 0) });
            }
          }
        }
      }
    }
    return thinLampSites(out, entry, ox, oy, cellM, footRM);
  }

  // ── Restored feathering & kerb ───────────────────────────────────────────
  const KERB_ALPHA = 0.12;
  const KERB_INSET_PX = 2;
  const RESTORED_BLUR_PX = 5;
  const RESTORED_BLUR_FRAC = 0.32;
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

  // ── Canvas pass & compositing ────────────────────────────────────────────
  const TEX_KEY = 'roadgeom_overlay';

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
    if (cx.setTransform) cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
    if (reused && typeof cx.filter === 'string') cx.filter = 'none';
    if (cx.clearRect) cx.clearRect(0, 0, size, size);
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    return layer;
  }

  function strokeOp(ctx, op, delta, css) {
    ctx.lineCap = op.cap || 'round';
    ctx.lineWidth = Math.max(1, op.w + delta);
    ctx.strokeStyle = css || cssOf(op.c);
    ctx.beginPath();
    ctx.moveTo(op.pts[0], op.pts[1]);
    for (let i = 2; i < op.pts.length; i += 2) ctx.lineTo(op.pts[i], op.pts[i + 1]);
    ctx.stroke();
    if (op.cap === 'butt') {
      ctx.fillStyle = ctx.strokeStyle;
      for (const at of [op.startRound ? 0 : -1, op.endRound ? op.pts.length - 2 : -1]) {
        if (at < 0) continue;
        ctx.beginPath(); ctx.arc(op.pts[at], op.pts[at + 1], ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  function strokeOps(ctx, ops, delta, css) {
    for (const op of ops) strokeOp(ctx, op, delta, css);
    ctx.lineCap = 'round';
  }

  function eraseOps(ctx, ops) {
    if (!ops.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    for (const op of ops) strokeOp(ctx, op, 0, '#000');
    ctx.restore();
  }

  function patternFill(ctx, pass, pattern, composite, tilePx) {
    const wrap = (v) => ((v % tilePx) + tilePx) % tilePx;
    ctx.save();
    ctx.globalCompositeOperation = composite;
    ctx.fillStyle = pattern;
    ctx.translate(wrap(pass.phaseX), wrap(pass.phaseY));
    ctx.fillRect(-tilePx, -tilePx, pass.size + tilePx * 2, pass.size + tilePx * 2);
    ctx.restore();
  }

  function patternOf(ctx, cache, name, tile) {
    if (cache[name] === undefined) cache[name] = (tile && ctx.createPattern(tile, 'repeat')) || null;
    return cache[name];
  }

  function beginCanvasPass(scene, texKey, alpha) {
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
    scene.roadGeomContainer.add(img);
    const pass = {
      ctx, tex, size, originX, originY, image: img,
      ops: [], decorOps: [], erases: [], pats: {}, scratch: [],
      phaseX: 0, phaseY: 0,
    };
    let curStyle = { w: 1, c: ROAD_COLOR };
    let curPts = null;
    pass.target = {
      clear() {
        pass.ops = []; pass.decorOps = []; pass.erases = []; curPts = null;
        ctx.clearRect(0, 0, size, size);
      },
      lineStyle(w, c, alpha, pavement) { curStyle = { w, c: c == null ? ROAD_COLOR : c, ...pavement }; },
      beginPath() { curPts = []; },
      moveTo(x, y) { curPts.push(x - originX, y - originY); },
      lineTo(x, y) { curPts.push(x - originX, y - originY); },
      strokePath() {
        if (curPts && curPts.length >= 4) pass.ops.push({ ...curStyle, pts: curPts });
        curPts = null;
      },
      eraseRect(x, y, w, h) { pass.erases.push([x - originX, y - originY, w, h]); },
      decorPath(w, c, pts, alpha = 1, roadWidth) {
        if (pts && pts.length >= 2) {
          pass.decorOps.push({ w, c, alpha, roadWidth, pts: pts.map((p) => ({ x: p.x - originX, y: p.y - originY })) });
        }
      },
      texturePhase(x, y) { pass.phaseX = Math.round(x - originX); pass.phaseY = Math.round(y - originY); },
    };
    pass.target._pass = pass;
    return pass;
  }

  function paintRailDecor(pass) {
    const { ctx } = pass;
    for (const op of pass.decorOps) {
      ctx.globalAlpha = op.alpha;
      ctx.lineWidth = op.w;
      ctx.strokeStyle = cssOf(op.c);
      ctx.beginPath();
      ctx.moveTo(op.pts[0].x, op.pts[0].y);
      for (let i = 1; i < op.pts.length; i++) ctx.lineTo(op.pts[i].x, op.pts[i].y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function surfaceTile(op, restored) {
    return op.surface ? global.RoadSurfaces?.tile(op.surface, restored)
      : selectedRoadTile(op.variant, restored);
  }

  function compositeWidths(pass, paintWidth) {
    const { ctx, size } = pass;
    ctx.clearRect(0, 0, size, size);
    const widths = [...new Set(pass.ops.map(op => op.w))].sort((a, b) => a - b);
    for (const width of widths) {
      const ops = pass.ops.filter(op => op.w === width);
      const layer = scratchLayer(size, pass.scratch, 2);
      if (!layer) continue;
      paintWidth({
        ...pass, ctx: layer.ctx,
        ops: ops.filter(op => !op.coverageOnly),
        decorOps: pass.decorOps.filter(op => op.roadWidth === width),
        erases: [], pats: {}, tex: { refresh() {} },
      });
      eraseOps(layer.ctx, ops.filter(op => op.coverageOnly && !op.surface));
      eraseOps(layer.ctx, (pass.occluders || []).filter(op => op.w > width));
      eraseOps(ctx, ops);
      ctx.drawImage(layer.canvas, 0, 0);
    }
    for (const [x, y, w, h] of pass.erases) ctx.clearRect(x, y, w, h);
    pass.tex.refresh();
  }

  function paintBaseWidth(pass) {
    const { ctx, size } = pass;
    ctx.clearRect(0, 0, size, size);
    const bedOps = pass.ops.filter(op => op.c === RAIL_COLOR || (!op.surface && !selectedRoadTile(op.variant, false)));
    if (bedOps.length) {
      strokeOps(ctx, bedOps, 0);
      const noise = patternOf(ctx, pass.pats, 'edge', edgeNoiseTile());
      if (noise) {
        patternFill(ctx, pass, noise, 'destination-out', STONE_TILE_PX);
        strokeOps(ctx, bedOps, -EDGE_FRINGE_PX);
      }
      const stones = patternOf(ctx, pass.pats, 'stone', stoneTile());
      if (stones) patternFill(ctx, pass, stones, 'source-atop', STONE_TILE_PX);
    }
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
      strokeOps(layer.ctx, ops, 0);
      const pat = tile && patternOf(layer.ctx, pass.pats, 'ra:' + variant, tile);
      if (pat) patternFill(layer.ctx, pass, pat, 'source-in', tile.width);
      if (ops[0].surface === 'md') softenEdge(layer, size, ops, pass.scratch, 1);
      ctx.drawImage(layer.canvas, 0, 0);
    }
    paintRailDecor(pass);
  }
  function commitBase(pass) { compositeWidths(pass, paintBaseWidth); }

  function paintRestoredWidth(pass) {
    const { ctx, size } = pass;
    ctx.clearRect(0, 0, size, size);
    const themes = new Map();
    for (const op of pass.ops) {
      const key = `${op.surface || ''}|${!!op.isPath}|${op.variant || ''}`;
      if (!themes.has(key)) themes.set(key, { isPath: !!op.isPath, surface: op.surface, ops: [] });
      themes.get(key).ops.push(op);
    }
    for (const { surface, ops } of [...themes.values()].sort((a, b) => Number(a.isPath) - Number(b.isPath))) {
      if (!ops.length) continue;
      const layer = scratchLayer(size, pass.scratch, 0);
      if (!layer) break;
      const lx = layer.ctx;
      const tile = surfaceTile(ops[0], true);
      const pat = tile && lx.createPattern(tile, 'repeat');
      strokeOps(lx, ops, 0);
      if (pat) patternFill(lx, pass, pat, 'source-in', tile.width);
      else if (!surface) {
        lx.save();
        lx.globalCompositeOperation = 'source-atop';
        strokeOps(lx, ops, 0, `rgba(255,255,255,${KERB_ALPHA})`);
        strokeOps(lx, ops, -KERB_INSET_PX);
        lx.restore();
      }
      softenEdge(layer, size, ops, pass.scratch, 1);
      ctx.drawImage(layer.canvas, 0, 0);
    }
  }
  function commitRestored(pass) { compositeWidths(pass, paintRestoredWidth); }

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
    return pass.target;
  }

  function strokeTarget(scene) {
    return scene.roadGeomGfx || canvasTarget(scene);
  }
  function restoredTarget(scene) {
    return scene.roadRestoredGfx || canvasRestoredTarget(scene);
  }

  function invalidate(scene) {
    if (scene) scene._roadGeomKey = null;
  }

  function draw(scene) {
    const g = strokeTarget(scene);
    if (!g) return;
    const container = scene.roadGeomContainer;
    const on = (scene.depth ?? 0) === 0;
    if (container) container.setVisible(on);
    if (!on) {
      if (scene._roadGeomKey !== null) {
        g.clear();
        if (g.commit) g.commit();
        const r = scene.roadRestoredGfx || scene._roadRestoredTarget;
        if (r) { r.clear(); if (r.commit) r.commit(); }
        scene._roadGeomKey = null;
      }
      return;
    }

    const frame = overlayFrame(scene, (entry) => !!entry.layers);
    const { baseCellIX, baseCellIY, tiles } = frame;
    const epoch = (typeof Streets !== 'undefined' && scene.save) ? Streets.epoch(scene.save) : 0;
    const previous = scene._roadGeomKey ? scene._roadGeomFrame : null;
    const paint = overlayPaintFrame(scene, frame, previous, epoch);
    let offset = paint;

    if (paint.rebuild) {
      const retained = retainedOverlayOffset(scene, previous, frame);
      if (claimOverlayRebuild(scene, 'road', !retained)) {
        scene._roadGeomFrame = paint;
        scene._roadGeomKey = paint.key;
        timedOverlayRebuild('road overlay rebuild',
          () => rebuild(scene, tiles, paint.fracX, paint.fracY, baseCellIX, baseCellIY));
      } else {
        offset = retained;
      }
    }
    if (container) container.setPosition(-offset.fracX * CELL_PX, -offset.fracY * CELL_PX);
  }

  // ── Keep-out (water & non-polygonal building floors) ─────────────────────
  function keepOut(scene, g, baseCellIX, baseCellIY) {
    if (!g.eraseRect || baseCellIX == null) return;
    const polyB = typeof BuildingOverlay !== 'undefined' && BuildingOverlay.enabled();
    const PAD = CELL_PX * 2;
    const minX = scene.viewLeft - PAD, maxX = scene.viewLeft + scene.viewSize + PAD;
    const minY = scene.viewTop - PAD, maxY = scene.viewTop + scene.viewSize + PAD;
    const ox0 = Math.floor((minX - scene.viewCenterX) / CELL_PX);
    const ox1 = Math.ceil((maxX - scene.viewCenterX) / CELL_PX);
    const oy0 = Math.floor((minY - scene.viewCenterY) / CELL_PX);
    const oy1 = Math.ceil((maxY - scene.viewCenterY) / CELL_PX);
    const pc = scene.cellsForRow ? viewAnchorCell(scene) : null;
    const t0 = {};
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

  function emitRuns(pts, proj, add) {
    const { projX, projY, minX, maxX, minY, maxY } = proj;
    let px = projX(pts[0].x), py = projY(pts[0].y);
    let run = [{ x: px, y: py }];
    for (let i = 1; i < pts.length; i++) {
      const qx = projX(pts[i].x), qy = projY(pts[i].y);
      const offscreen =
        (px < minX && qx < minX) || (px > maxX && qx > maxX) ||
        (py < minY && qy < minY) || (py > maxY && qy > maxY);
      if (offscreen) { add(run); run = [{ x: qx, y: qy }]; }
      else run.push({ x: qx, y: qy });
      px = qx; py = qy;
    }
    add(run);
  }

  function strokeBuckets(g, runsByStyle, alpha) {
    const styles = [...runsByStyle.values()]
      .sort((a, b) => (a.widthPx - b.widthPx) || (a.color - b.color)
        || (Number(!!a.isPath) - Number(!!b.isPath)) || String(a.variant || '').localeCompare(String(b.variant || '')));
    for (const { widthPx, color, runs, variant, isPath, surface, coverageOnly, cap, startRound, endRound } of styles) {
      g.lineStyle(widthPx, color, alpha, { variant, isPath, surface, coverageOnly, cap, startRound, endRound });
      for (const run of runs) {
        g.beginPath();
        g.moveTo(run[0].x, run[0].y);
        for (let i = 1; i < run.length; i++) g.lineTo(run[i].x, run[i].y);
        g.strokePath();
      }
    }
  }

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
          if (f.type !== 2 || !f.geom) continue;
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

  // Select the frontage in the footprint's own pixel frame, independent of the
  // viewport. A house near a tile boundary can face a street on the next tile.
  function streetFront(shape, tx, ty, tileEdgeM, cellM, roadsOnly = false) {
    if (!shape?.ring?.length) return null;
    const scale = CELL_PX / cellM, ox = tx * tileEdgeM, oy = ty * tileEdgeM;
    const ring = [];
    for (let i = 0; i < shape.ring.length; i += 2)
      ring.push({ x: shape.ring[i] * scale, y: shape.ring[i + 1] * scale });
    const box = WorldGen.bboxOf([ring]), reach = BuildingLowPoly.DOOR.reach;
    const tiles = [];
    forEachLoadedTile(tx, ty, (entry, x, y) => {
      if (!entry.layers) return;
      const size = tileEdgeM * scale, left = (x - tx) * size, top = (y - ty) * size;
      if (left <= box.maxX + reach && left + size >= box.minX - reach &&
          top <= box.maxY + reach && top + size >= box.minY - reach) tiles.push({ entry, tx: x, ty: y });
    });
    const streets = [];
    for (const { f, line, mvtToM, originMx, originMy } of transportLines(tiles)) {
      if (roadsOnly && !StreetVariants.isVehicleTags(f.tags)) continue;
      let a = null;
      for (const p of line) {
        const b = { x: (originMx - ox + p.x * mvtToM) * scale, y: (originMy - oy + p.y * mvtToM) * scale };
        if (a && Math.min(a.x, b.x) <= box.maxX + reach && Math.max(a.x, b.x) >= box.minX - reach &&
            Math.min(a.y, b.y) <= box.maxY + reach && Math.max(a.y, b.y) >= box.minY - reach) streets.push([a, b]);
        a = b;
      }
    }
    const door = streets.length && BuildingLowPoly.streetDoor(ring, streets);
    return door ? { x: ox + door.center.x / scale, y: oy + door.center.y / scale } : null;
  }

  // Split a world-metre polyline at the circular HomeVariant boundary.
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

  // Unified base / restored geometry rebuild pass.
  function rebuildPass(scene, tiles, proj, baseCellIX, baseCellIY, g, restored) {
    if (!g) return;
    if (restored && g._pass) g._pass.occluders = scene._roadGeomTarget?._pass?.ops || [];
    g.clear();
    const { projX, projY } = proj;
    const S = (typeof Streets !== 'undefined') ? Streets : null;
    if (!restored || (S && scene.save)) {
      const runsByStyle = new Map();
      const railRuns = [];
      const addRun = (widthPx, color, run, isRail, variant, isPath, cutStart = false, cutEnd = false, surface = null, coverageOnly = false) => {
        if (run.length < 2) return;
        const k = `${widthPx}|${color}|${variant || ''}|${!!isPath}|${cutStart}|${cutEnd}|${surface || ''}|${coverageOnly}`;
        let bucket = runsByStyle.get(k);
        if (!bucket) {
          bucket = {
            widthPx, color, variant, isPath, surface, coverageOnly,
            cap: surface && (cutStart || cutEnd) ? 'butt' : 'round',
            startRound: !cutStart, endRound: !cutEnd, runs: [],
          };
          runsByStyle.set(k, bucket);
        }
        bucket.runs.push(run);
        if (isRail) railRuns.push({ run, widthPx });
      };

      for (const r of transportLines(tiles)) {
        const { f, line, i, mvtToM, originMx, originMy, tileKey, entry, fi } = r;
        const isRail = RAIL_CLASSES.has((f.tags && f.tags.class) || '');
        if (restored && isRail) continue;
        const repaired = (S && scene.save && !isRail)
          ? S.restoredList(scene.save, tileKey, S.lineKey(f, i), S.isWalkingPath(f.tags)) : null;
        if (restored && !(repaired && repaired.length)) continue;

        const widthPx = widthPxFor(scene, f.tags);
        const color = restored ? restoredColorFor(f.tags) : colorFor(f.tags);
        const surface = global.RoadSurfaces?.familyFor(f.tags);
        if (surface && S) {
          const length = S.lineLengthM(line, mvtToM);
          const repClip = S.intersect(repaired || [], [[0, length]]);
          const emitSurface = (intervals, coverageOnly) => {
            for (const [a, b] of intervals) {
              if (!(b > a)) continue;
              const pts = S.subLineM(line, mvtToM, a, b).map(p => ({ x: originMx + p.x, y: originMy + p.y }));
              emitRuns(pts, proj, run => addRun(widthPx, color, run, false, null, false,
                a > 1e-5, b < length - 1e-5, surface, coverageOnly));
            }
          };
          if (restored) emitSurface(repClip, false);
          else {
            emitSurface(S.subtract([[0, length]], repClip), false);
            emitSurface(repClip, true);
          }
          continue;
        }

        const styles = !isRail && global.StreetVariants && S
          ? StreetVariants.lineStyles(entry, f, fi, i, mvtToM)
          : (restored ? [{ a: 0, b: Infinity }] : [null]);
        for (const style of styles) {
          const intervals = restored ? S.intersect(repaired, [[style.a, style.b]]) : [null];
          for (const iv of intervals) {
            const sub = iv ? S.subLineM(line, mvtToM, iv[0], iv[1])
              : style ? S.subLineM(line, mvtToM, style.a, style.b)
              : line.map(p => ({ x: p.x * mvtToM, y: p.y * mvtToM }));
            if (!sub || sub.length < 2) continue;
            const variant = global.StreetVariants?.pavementVariantFor(f.tags, style?.variant);
            const hex = global.StreetVariants?.stoneColorFor(variant, restored);
            const tint = hex ? parseInt(hex.slice(1), 16) : color;
            const pts = sub.map(p => ({ x: originMx + p.x, y: originMy + p.y }));
            for (const part of homeRoadRuns(scene, pts)) {
              emitRuns(part.pts, proj, run => addRun(widthPx, part.home ? color : tint, run,
                isRail, part.home ? undefined : variant, PATH_CLASSES.has(f.tags?.class)));
            }
          }
        }
        if (!restored && g._pass && !isRail && repaired?.length) {
          for (const [a, b] of repaired) {
            const sub = S.subLineM(line, mvtToM, a, b);
            if (!sub || sub.length < 2) continue;
            const pts = sub.map(p => ({ x: originMx + p.x, y: originMy + p.y }));
            emitRuns(pts, proj, run => addRun(widthPx, color, run, false, null, false, false, false, null, true));
          }
        }
      }

      strokeBuckets(g, runsByStyle, restored ? RESTORED_ALPHA : ALPHA);
      if (!restored && g.decorPath) for (const { run, widthPx } of railRuns) emitRailDecor(scene, g, run, widthPx);
    }
    keepOut(scene, g, baseCellIX, baseCellIY);
    if (g.texturePhase) g.texturePhase(projX(0), projY(0));
    if (g.commit) g.commit();
  }

  function rebuild(scene, tiles, fracX, fracY, baseCellIX, baseCellIY) {
    const proj = overlayProjection(scene, fracX, fracY);
    rebuildPass(scene, tiles, proj, baseCellIX, baseCellIY, strokeTarget(scene), false);
    rebuildPass(scene, tiles, proj, baseCellIX, baseCellIY, restoredTarget(scene), true);
  }

  global.RoadOverlay = {
    COBBLE_PX,
    primaryColor, labelInk, ALPHA, RESTORED_ALPHA, VARIANT_SHADE_ALPHA,
    homeRoadRuns, transportLines, streetFront, lampSitesForTile,
    LAMP_DARK_CELLS, LAMP_SITE_R_CELLS, LAMP_DRAW_CELLS, LAMP_FOOT_R_CELLS,
    LAMP_LIGHT_RISE_CELLS, LAMP_LIGHT_OFFSET_CELLS,
    draw, invalidate, colorFor, paintPavementTile,
    roadMaterialFor, selectedRoadTile, prepareMaterials,
    RESTORED_BLUR_PX, RESTORED_BLUR_FRAC, blurForWidth, softenEdge,
  };
})(window);
