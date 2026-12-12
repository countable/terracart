// Original OSM building geometry overlay — POLYGONAL footprints.
// Floors share the cached ground canvas. Standing 3D buildings use WebGL
// (BuildingLowPoly) and retained WallPerspective prisms for castles, forts,
// temples and open interiors; non-WebGL fallbacks draw flat-colored footprints.
(function (global) {
  const CASTLE = 12;

  const FLOOR_FALLBACK = { 9: 0xae685d, 11: 0xaa9577, 12: 0x919395 };
  const floorColor = (tier, claimed = true) =>
    (!claimed && typeof UNCLAIMED_BUILDING_BASE !== 'undefined') ? UNCLAIMED_BUILDING_BASE.floors[tier]
      : (typeof COLORS !== 'undefined' && COLORS[tier] != null) ? COLORS[tier]
      : (FLOOR_FALLBACK[tier] ?? 0xae685d);

  const FACE_MUL = 0.4;
  const mix = BiomeProfiles.mixHex;
  const dim = (c, m) => mix(0x000000, c, m);
  const faceColor = (tier, claimed = true) => {
    if (!claimed && typeof UNCLAIMED_BUILDING_BASE !== 'undefined') return UNCLAIMED_BUILDING_BASE.faces[tier];
    const tbl = (typeof Render !== 'undefined' && Render.BUILDING_FACE_COLOR) || null;
    return (tbl && tbl[tier] != null) ? tbl[tier] : dim(floorColor(tier), FACE_MUL);
  };
  const facePx = (tier) => {
    const tbl = (typeof Render !== 'undefined' && Render.BUILDING_FACE_PX) || null;
    return (tbl && tbl[tier] != null) ? tbl[tier] : (tier === CASTLE ? 11 : 7);
  };

  const OUTLINE_MUL = 0.5;
  const CLEARED_SHADOW = 0x000000;
  const CLEARED_SHADOW_ALPHA = 0.2;
  const OUTLINE_PX = 1;

  const shadeOf = (claimed) => {
    if (claimed || typeof unclaimedShade !== 'function') return (c) => c;
    return (c) => unclaimedShade(c);
  };
  const tuneOf = (claimed) => {
    if (claimed || typeof unclaimedMaterialColor !== 'function') return buildingBackgroundColor;
    return (c) => buildingBackgroundColor(unclaimedMaterialColor(c));
  };

  const SLIME_FALLBACK = 0x1e3b24;
  const SLIME_FALLBACK_A = 0.73;
  const SLIME_ALPHA = 0.8;
  const CASTLE_SLIME_ALPHA = SLIME_ALPHA / 2;
  const SLIME_PER_PX2 = 1 / (30 * 30);
  const SLIME_MAX = 28;
  const SLIME_MIN_R = 5, SLIME_MAX_R = 11;
  const SLIME_LOBES = 9;
  const SLIME_WOBBLE = 0.45;
  const SLIME_TRIES = 6;
  const SLIME_CACHE_MAX = 2048;

  const slimeColor = (floor, shade) => {
    const s = shade(shade(floor));
    return s === floor ? mix(floor, SLIME_FALLBACK, SLIME_FALLBACK_A) : s;
  };

  const seedOf = (tx, ty, ring, key) => {
    let h = (0x811c9dc5 ^ ((tx & 0xffff) << 16) ^ (ty & 0xffff)) >>> 0;
    const eat = (n) => { h = Math.imul(h ^ (n | 0), 0x01000193) >>> 0; };
    if (key) for (let i = 0; i < key.length; i++) eat(key.charCodeAt(i));
    for (let i = 0; i < ring.length; i++) eat(Math.round(ring[i] * 16));
    return h >>> 0;
  };
  const rngFrom = (seed) => WorldGen.makeRng(seed);

  const polyArea = (pts) => {
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
    return Math.abs(a) / 2;
  };
  const inPoly = (pts, x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const yi = pts[i].y, yj = pts[j].y;
      if ((yi > y) !== (yj > y) && x < ((pts[j].x - pts[i].x) * (y - yi)) / (yj - yi) + pts[i].x) inside = !inside;
    }
    return inside;
  };

  const slimeCache = new Map();
  function slimeBlobs(d) {
    let blobs = slimeCache.get(d.seed);
    if (blobs) return blobs;
    const w = d.right - d.left, h = d.south - d.north;
    const area = polyArea(d.pts);
    const n = clamp(Math.round(area * SLIME_PER_PX2), 1, SLIME_MAX);
    const maxR = clamp(Math.sqrt(area) / 3, 2, SLIME_MAX_R);
    const minR = Math.min(SLIME_MIN_R, maxR);
    const rnd = rngFrom(d.seed);
    blobs = [];
    for (let i = 0; i < n; i++) {
      let cx = 0, cy = 0, ok = false;
      for (let t = 0; t < SLIME_TRIES && !ok; t++) {
        cx = d.left + rnd() * w; cy = d.north + rnd() * h;
        ok = inPoly(d.pts, cx, cy);
      }
      if (!ok) continue;
      const r = minR + rnd() * (maxR - minR);
      const spin = rnd() * Math.PI * 2;
      const pts = [];
      for (let k = 0; k < SLIME_LOBES; k++) {
        const a = spin + (k / SLIME_LOBES) * Math.PI * 2;
        const rr = r * (1 + (rnd() * 2 - 1) * SLIME_WOBBLE);
        pts.push({ x: cx - d.left + Math.cos(a) * rr, y: cy - d.north + Math.sin(a) * rr });
      }
      blobs.push(pts);
    }
    if (slimeCache.size >= SLIME_CACHE_MAX) slimeCache.clear();
    slimeCache.set(d.seed, blobs);
    return blobs;
  }

  const castleStone = (claimed, key) => {
    const style = buildingBackgroundMaterial(CastleStyles.get(key, claimed));
    const top = style.rampart.woodTop ? style.wood : style.stone;
    return { body: style.stone.BODY, lite: top.LITE, dark: style.stone.DARK, top: top.BODY, style };
  };

  function castleCrown(d, claimed, rampart, length) {
    if (!d.castleStyle) {
      const geometry = CastleStyles.renderStyle(d.key, claimed).geometry;
      const width = geometry.merlonWidth, height = geometry.merlonHeight, pitch = geometry.merlonPitch;
      const count = Math.floor(length / pitch);
      return { width, height, pitch, count, offset: (length - (count - 1) * pitch - width) / 2 };
    }
    const width = rampart.toothWidth;
    const count = length < width ? 0 : Math.max(1, Math.round((length - width) / 8) + 1);
    return { width, height: rampart.toothHeight, count, pitch: count > 1 ? (length - width) / (count - 1) : length, offset: 0 };
  }

  const GRID_FALLBACK = { width: 1, color: 0x000000, alpha: 0.08, dash: 4, gap: 4 };
  const gridStyle = () => ((typeof Render !== 'undefined' && Render.GRID_LINE) || GRID_FALLBACK);
  const LUMA_FLIP = 0.42;
  const GRID_OVER_FLOOR_MUL = 2;
  const gridInkFor = (style, floor) => ({
    ...style,
    alpha: style.alpha * GRID_OVER_FLOOR_MUL,
    color: luminance(floor) >= LUMA_FLIP ? style.color : 0xffffff,
  });

  function enabled() {
    return (typeof global === 'undefined') || global.__POLY_BUILDINGS !== false;
  }
  function setEnabled(scene, on) {
    global.__POLY_BUILDINGS = !!on;
    invalidate(scene);
    if (typeof RoadOverlay !== 'undefined') RoadOverlay.invalidate(scene);
    return !!on;
  }

  const TEX_KEY = 'buildinggeom_overlay';

  function scaledTile(src, scale) {
    const n = Math.round(1 / scale);
    if (!(n > 1)) return src;
    const canvas = document.createElement('canvas');
    canvas.width = src.width; canvas.height = src.height;
    const c = canvas.getContext?.('2d');
    if (!c) return src;
    c.imageSmoothingEnabled = false;
    const w = src.width / n, h = src.height / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) c.drawImage(src, x * w, y * h, w, h);
    return canvas;
  }

  function canvasTarget(scene) {
    if (typeof document === 'undefined' || !scene.textures || !scene.buildingGeomContainer) return null;
    if (scene._buildingGeomTarget) return scene._buildingGeomTarget;
    if (scene.textures.exists(TEX_KEY)) scene.textures.remove(TEX_KEY);
    const { tex, x: originX, y: originY, cw: size } = Render.viewportCanvas(scene, TEX_KEY, CELL_PX * 2);
    if (!tex) return null;
    const ctx = tex.getContext();
    ctx.lineJoin = 'round';
    const img = scene.add.image(originX, originY, TEX_KEY).setOrigin(0, 0);
    scene.buildingGeomContainer.add(img);
    const patterns = new Map();
    const patternFor = (tier) => {
      if (patterns.has(tier)) return patterns.get(tier);
      let p = null;
      const home = tier === 'home';
      const key = tier === 'fdr-bastion' ? 'fdr_castle_bastion_floor' : tier === 'fdr-archive' ? 'fdr_castle_archive_floor' : tier === 'fdr-wreck' ? 'fdr_castle_wreck_floor' : tier === 'fdr' ? 'fdr_castle_floor' : tier === 11 || home ? 'biome11_0' : scene.textures.exists(`interior_floor_${tier}`) ? `interior_floor_${tier}`
        : tier === CASTLE && scene.textures.exists('castle_paving') ? 'castle_paving' : `biome${tier}_0`;
      if (scene.textures.exists(key)) {
        let src = scene.textures.get(key).getSourceImage();
        if (src && src.width && src.height) {
          if (home) src = scaledTile(src, HomeArea.HOUSE.floorTexScale);
          p = { fill: ctx.createPattern(src, 'repeat'), width: src.width, height: src.height };
        }
      }
      patterns.set(tier, p);
      return p;
    };
    let phaseX = 0, phaseY = 0;
    const wrap = (v, period) => ((v % period) + period) % period;
    const trace = (pts, holes = []) => {
      ctx.beginPath();
      for (const ring of [pts, ...holes]) {
        ctx.moveTo(ring[0].x - originX, ring[0].y - originY);
        for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i].x - originX, ring[i].y - originY);
        ctx.closePath();
      }
    };
    const target = {
      clear() { ctx.clearRect(0, 0, size, size); },
      fillPoly(pts, color, alpha, holes = []) {
        if (!pts || pts.length < 3) return;
        trace(pts, holes);
        ctx.fillStyle = alpha == null ? cssOf(color) : rgbaOf(color, alpha);
        ctx.fill('evenodd');
      },
      strokePoly(pts, width, color) {
        if (!pts || pts.length < 3) return;
        trace(pts);
        ctx.lineWidth = width;
        ctx.strokeStyle = cssOf(color);
        ctx.stroke();
      },
      gridPoly(pts, style) {
        if (!pts || pts.length < 3) return;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of pts) {
          if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
          if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
        }
        x0 -= originX; x1 -= originX; y0 -= originY; y1 -= originY;
        const vx = scene.viewLeft - originX, vy = scene.viewTop - originY;
        const gx = vx + CELL_PX / 2, gy = vy + CELL_PX / 2;
        const period = style.dash + style.gap;
        const phase = (v) => v - Math.ceil(v / period) * period;
        ctx.save();
        trace(pts);
        ctx.clip();
        ctx.lineWidth = style.width;
        ctx.strokeStyle = rgbaOf(style.color, style.alpha);
        ctx.setLineDash(style.gap > 0 ? [style.dash, style.gap] : []);
        ctx.beginPath();
        for (let x = gx + Math.ceil((x0 - gx) / CELL_PX) * CELL_PX; x <= x1; x += CELL_PX) {
          const sy = phase(vy) + Math.floor((y0 - phase(vy)) / period) * period;
          const cx = Math.round(x) + 0.5;
          ctx.moveTo(cx, sy);
          ctx.lineTo(cx, y1);
        }
        for (let y = gy + Math.ceil((y0 - gy) / CELL_PX) * CELL_PX; y <= y1; y += CELL_PX) {
          const sx = phase(vx) + Math.floor((x0 - phase(vx)) / period) * period;
          const cy = Math.round(y) + 0.5;
          ctx.moveTo(sx, cy);
          ctx.lineTo(x1, cy);
        }
        ctx.stroke();
        ctx.restore();
      },
      blobsPoly(pts, blobs, ox, oy, color, alpha) {
        if (!pts || pts.length < 3 || !blobs || !blobs.length) return;
        ctx.save();
        trace(pts);
        ctx.clip();
        ctx.fillStyle = rgbaOf(color, alpha);
        ctx.beginPath();
        for (const b of blobs) {
          ctx.moveTo(b[0].x + ox - originX, b[0].y + oy - originY);
          for (let i = 1; i < b.length; i++) ctx.lineTo(b[i].x + ox - originX, b[i].y + oy - originY);
          ctx.closePath();
        }
        ctx.fill();
        ctx.restore();
      },
      texturePoly(pts, tier, holes = [], scale = 1, alpha = 1, anchor = null) {
        const p = patternFor(tier);
        if (!p || !pts || pts.length < 3) return;
        ctx.save();
        trace(pts, holes);
        ctx.clip('evenodd');
        ctx.fillStyle = p.fill;
        ctx.globalAlpha = alpha;
        const grid = anchor === 'grid', [ox, oy] = grid ? HomeArea.HOUSE.floorTexOffsetPx : [0, 0];
        const ax = grid ? Math.round(scene.viewLeft + CELL_PX / 2 - originX + ox) : phaseX;
        const ay = grid ? Math.round(scene.viewTop + CELL_PX / 2 - originY + oy) : phaseY;
        const x = wrap(ax, p.width * scale), y = wrap(ay, p.height * scale);
        ctx.translate(x, y);
        if (scale !== 1) ctx.scale(scale, scale);
        ctx.fillRect(-x / scale, -y / scale, size / scale, size / scale);
        ctx.restore();
      },
      wreckPoly(d) {
        if (!scene.textures.exists('house_wreck')) return;
        const source = scene.textures.get('house_wreck').getSourceImage();
        ctx.save(); trace(d.pts); ctx.clip();
        ctx.drawImage(source, d.left - originX, d.north - originY, d.right - d.left, d.south - d.north);
        ctx.restore();
      },
      castleShadow(model, blocks) {
        ctx.save(); trace(model.footprint); ctx.clip(); ctx.beginPath();
        const append = points => {
          if (points.length < 3) return;
          let area = 0;
          for (let i = 0; i < points.length; i++) {
            const a = points[i], b = points[(i + 1) % points.length];
            area += a.x * b.y - b.x * a.y;
          }
          if (Math.abs(area) < 1e-6) return;
          const ordered = area < 0 ? points.slice().reverse() : points;
          ctx.moveTo(ordered[0].x - originX, ordered[0].y - originY);
          for (let i = 1; i < ordered.length; i++) ctx.lineTo(ordered[i].x - originX, ordered[i].y - originY);
          ctx.closePath();
        };
        for (const block of blocks) {
          for (const face of block.materialFaces || []) {
            if (face.material !== 'stone' && face.material !== 'roof') continue;
            append(face.points.map(p => ({ x: p.x, y: p.y + p.z * .20 })));
          }
          if (block.bottom === 0) {
            const ring = block.points, cx = block.x, cy = block.y;
            append(ring.map(p => {
              const dx = p.x - cx, dy = p.y - cy, length = Math.hypot(dx, dy) || 1;
              return { x: p.x + dx / length * 1.5, y: p.y + dy / length * 1.5 };
            }));
          }
        }
        ctx.fillStyle = '#30382f'; ctx.globalAlpha = .22;
        ctx.fill(); ctx.restore();
      },
      templePoly(pts, activated, dark) {
        ctx.save();
        ctx.translate(-originX, -originY);
        TempleArt.draw(ctx, pts, { activated, dark, faces: false, background: true });
        ctx.restore();
      },
      texturePhase(x, y) { phaseX = Math.round(x - originX); phaseY = Math.round(y - originY); },
      commit() { tex.refresh(); },
    };
    scene._buildingGeomTarget = target;
    return target;
  }
  function fillTarget(scene) {
    return scene.buildingGeomGfx || canvasTarget(scene);
  }

  function perspectiveEdges(scene, d, isMine) {
    const shade = shadeOf(isMine), tune = tuneOf(isMine);
    const stone = d.tier === CASTLE && !d.templeZone ? castleStone(isMine, d.castleStyle || d.key) : null;
    const temple = d.templeZone ? TempleArt.palette(isMine, d.templeKind === 'tar', true) : null;
    const rampart = stone?.style.rampart;
    const height = temple ? TempleArt.geometry.wallHeight : rampart ? rampart.wallHeight : d.tier === 11 ? 5 : facePx(d.tier);
    const face = temple ? temple.face : stone ? stone.style.stone.FACE : tune(shade(faceColor(d.tier, isMine)));
    const top = temple ? temple.coping : stone ? stone.top : tune(shade(floorColor(d.tier, isMine)));
    const dark = temple ? temple.outline : stone ? stone.dark : tune(dim(shade(floorColor(d.tier, isMine)), OUTLINE_MUL));
    const thickness = temple ? TempleArt.geometry.wallThickness : rampart ? rampart.topDepth : d.tier === 11 ? 3 : 1;
    const points = d.pts;
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      area += a.x * b.y - b.x * a.y;
    }
    const winding = Math.sign(area);
    const clipFootprint = rampart || d.tier === 11 ? PolygonGeometry.createFootprintClipper(points) : null;
    let palisadeIndex = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
      if (!length) continue;
      const nx = -dy / length * winding, ny = dx / length * winding;
      const spec = { ax: a.x, ay: a.y, bx: b.x, by: b.y, nx, ny, height, thickness, face, top, dark, clipFootprint };
      if (rampart) {
        const { width, height: toothHeight, count, pitch, offset } = castleCrown(d, isMine, rampart, length);
        const missing = [];
        for (let tooth = 0; tooth < count; tooth++) {
          if (rampart.broken && tooth % 4 === 2) missing.push(tooth);
        }
        Object.assign(spec, { crownTop: stone.lite, toothWidth: width, toothHeight, merlons: count, toothPitch: pitch, toothOffset: offset, missing });
      }
      if (d.tier === 11 && !temple) {
        const count = Math.max(1, Math.round(length / WallMaterials.WOOD.pitch));
        for (let j = 0; j < count; j++) {
          const lo = j / count, hi = Math.min(1, lo + WallMaterials.WOOD.width / length);
          WallPerspective.palisade(scene, 'polygon', {
            ...spec, postIndex: palisadeIndex++, tint: tune(shade(0xffffff)),
            ax: a.x + dx * lo, ay: a.y + dy * lo, bx: a.x + dx * hi, by: a.y + dy * hi
          });
        }
      } else {
        WallPerspective.addSegment(scene, 'polygon', spec);
        const previous = points[(i + points.length - 1) % points.length];
        const px = a.x - previous.x, py = a.y - previous.y, plen = Math.hypot(px, py);
        if (plen && (px * dy - py * dx) * winding < 0) {
          const bevel = [a,
            { x: a.x - py / plen * winding * thickness, y: a.y + px / plen * winding * thickness },
            { x: a.x + nx * thickness, y: a.y + ny * thickness }];
          for (const part of !WallPerspective.inView(scene, bevel, 0, height) ? []
            : clipFootprint ? clipFootprint(bevel) : [bevel])
            WallPerspective.prism(scene, 'polygon', part, 0, height, { face, top, dark });
        }
      }
    }
  }

  function invalidate(scene) {
    if (scene) {
      scene._buildingGeomKey = null;
      scene._buildingGeomPending?.steps?.return?.();
      scene._buildingGeomPending = null;
    }
  }

  function draw(scene) {
    const g = fillTarget(scene);
    if (!g) return;
    const container = scene.buildingGeomContainer;
    const on = (scene.depth ?? 0) === 0 && enabled();
    if (container) container.setVisible(on);
    if (scene.buildingWallContainer) scene.buildingWallContainer.setVisible((scene.depth ?? 0) === 0);
    if (!on) {
      scene._proceduralBuildings = new Map();
      scene._fdrCastleLayouts = new Map();
      if (typeof BuildingLowPoly !== 'undefined') BuildingLowPoly.clear(scene);
      if (typeof WallPerspective !== 'undefined') {
        WallPerspective.clear(scene, 'polygon');
        WallPerspective.clear(scene, 'home');
        WallPerspective.clear(scene, 'castles');
      }
      if (scene._buildingGeomPainted) {
        g.clear();
        if (g.commit) g.commit();
        scene._buildingGeomPainted = false;
      }
      scene._buildingGeomKey = null;
      scene._buildingGeomPending?.steps?.return?.();
      scene._buildingGeomPending = null;
      return;
    }

    const frame = overlayFrame(scene, (entry) => !!entry.buildingShapes || !!entry.retailInteriors
      || (!!entry.objects && (Render.proceduralBuildings?.() || !!scene.save?.starterShopId)));
    const { tiles } = frame;
    const previous = scene._buildingGeomKey ? scene._buildingGeomFrame : null;
    const paint = overlayPaintFrame(scene, frame, previous, claimEpoch(scene));
    let offset = paint;
    let pending = scene._buildingGeomPending;
    if (pending && pending.key !== paint.key) {
      pending.steps.return?.();
      scene._buildingGeomPending = pending = null;
    }
    let handledPending = false;
    if (pending) {
      const retained = retainedOverlayOffset(scene, previous, frame);
      if (!retained) {
        pending.steps.return?.();
        scene._buildingGeomPending = pending = null;
      } else {
        handledPending = true;
        if (claimOverlayRebuild(scene, 'building', false)) {
          timedOverlayRebuild('building overlay rebuild', () => finishRebuild(pending.steps));
          scene._buildingGeomFrame = pending.paint;
          scene._buildingGeomKey = pending.key;
          scene._buildingGeomPainted = true;
          scene._buildingGeomPending = null;
          offset = pending.paint;
        } else offset = retained;
      }
    }
    if (!handledPending && paint.rebuild) {
      const retained = retainedOverlayOffset(scene, previous, frame);
      if (claimOverlayRebuild(scene, 'building', !retained)) {
        const steps = rebuildSteps(scene, tiles, paint.fracX, paint.fracY);
        if (previous && retained && Number.isFinite(scene._overlayFrameSeq)) {
          timedOverlayRebuild('building overlay plan frame', () => steps.next());
          scene._buildingGeomPending = { key: paint.key, paint, steps };
          offset = retained;
        } else {
          timedOverlayRebuild('building overlay rebuild', () => finishRebuild(steps));
          scene._buildingGeomFrame = paint;
          scene._buildingGeomKey = paint.key;
          scene._buildingGeomPainted = true;
        }
      } else {
        offset = retained;
      }
    }
    if (scene._lowpoly) BuildingLowPoly.offset(scene, -offset.fracX * CELL_PX, -offset.fracY * CELL_PX);
    if (container) container.setPosition(-offset.fracX * CELL_PX, -offset.fracY * CELL_PX);
    if (typeof WallPerspective !== 'undefined') {
      WallPerspective.offset(scene, 'polygon', -offset.fracX * CELL_PX, -offset.fracY * CELL_PX);
      WallPerspective.offset(scene, 'castles', -offset.fracX * CELL_PX, -offset.fracY * CELL_PX);
      WallPerspective.offset(scene, 'home', -offset.fracX * CELL_PX, -offset.fracY * CELL_PX);
    }
  }

  function specialtyFor(save, house) {
    const role = Houses.displayRole(save, house);
    return role === 'shop' ? Shops.lineFor(save, house).theme : role;
  }
  function authoredRecipe(scene, object, role) {
    if (typeof AuthoredBuildings === 'undefined') return null;
    const display = Houses.displayRole(scene.save, object);
    return AuthoredBuildings.recipeFor(role, object.id, Shops.shopTier(scene.save, object, display) || 1,
      role === 'wizard' && Houses.wizardTowerIdentity(scene.save, object) === 'second');
  }
  function claimEpoch(scene) {
    const s = scene.save || {};
    const n = (o) => (o ? (Array.isArray(o) ? o.length : Object.keys(o).length) : 0);
    return [s.mode, !!scene._headingUp, scene.game?.renderer?.type, Render.buildingArtStyle, scene.buildingRoofVariant, scene.buildingRoofDetail, scene.buildingStoreys].join(':') + ',' + n(s.restoredHouses) + ',' + n(s.unlockedForts) + ',' + n(s.claimedCastles)
      // The shine ledgers too: a shining house wears its own material (Render.buildingShines).
      + ',' + JSON.stringify([s.restoredHouses, s.restoredCastles, s.shopLines, s.shopTiers, s.bookshopId, s.petshopId, s.starterBlacksmithId, s.shinyHouses, s.wreckOffers])
      + ',' + Object.keys(s.hives || {}).filter(id => s.hives[id].hp === 0).sort().join('|')
      + ',' + (s.starterShopId || '') + ',' + HomeArea.storeys(s) + ',' + Object.values(s.temples || {}).filter(r => r.active).length
      + ',' + (scene.homeInside ? Number(!!scene.homeInside()) : '')
      + ',' + (scene.activeInterior?.()?.key || '');
  }

  function* rebuildSteps(scene, tiles, fracX, fracY) {
    const profile = window.__boot;
    let stageAt = profile ? performance.now() : 0;
    const stage = (name) => {
      if (!profile) return;
      const now = performance.now();
      profile.tick(name, now - stageAt);
      stageAt = now;
    };
    const g = fillTarget(scene);
    const procedural = Render.proceduralBuildings?.() && !!scene.buildingWallContainer && typeof scene.add?.graphics === 'function';
    const perspective = typeof WallPerspective !== 'undefined' && (WallPerspective.active(scene) || procedural) && !!scene.buildingWallContainer;
    const fdrCastles = perspective && typeof FDRCastleGeometry !== 'undefined'
      && scene.textures?.exists('fdr_castle_atlas');
    const lowpoly = typeof BuildingLowPoly !== 'undefined' && BuildingLowPoly.active(scene);
    const homePrisms = !!(scene.buildingWallContainer && scene.add && scene.textures)
      && typeof WallPerspective !== 'undefined' && typeof scene.add.graphics === 'function';
    let homeBegun = false;
    const { projX, projY, minX, maxX, minY, maxY } = overlayProjection(scene, fracX, fracY);

    const doorStreets = [];
    if (lowpoly && typeof RoadOverlay !== 'undefined' && typeof RoadOverlay.transportLines === 'function') {
      for (const { line, mvtToM, originMx, originMy } of RoadOverlay.transportLines(tiles.filter(t => t.entry.layers))) {
        for (let i = 1; i < line.length; i++) doorStreets.push([line[i - 1], line[i]].map(p => ({
          x: projX(originMx + p.x * mvtToM), y: projY(originMy + p.y * mvtToM),
        })));
      }
    }

    const claimMemo = new Map();
    const claimed = (k) => {
      if (!k) return true;
      let v = claimMemo.get(k);
      if (v === undefined) {
        v = scene.isClaimedKey ? scene.isClaimedKey(k) : true;
        claimMemo.set(k, v);
      }
      return v;
    };

    const GRID = gridStyle();
    const draws = [];
    for (const { tx, ty, entry } of tiles) {
      const originMx = tx * entry.tileEdgeM;
      const originMy = ty * entry.tileEdgeM;
      const objects = (entry.objects || []).filter(o => o.kind === 'house');
      const objectsById = new Map(objects.map(o => [o.id, o]));
      const matched = new Set();
      let shapes = entry.clearedShapes
        ? entry.clearedShapes.map(s => ({ ...s, cleared: true })).concat(entry.buildingShapes || [])
        : (entry.buildingShapes || []);
      const homeId = scene.save?.starterShopId;
      if (objectsById.has(homeId) && !shapes.some(shape => !shape.cleared && shape.key === homeId)) {
        const cabin = HomeArea.cabinShape(scene.save, scene.cellM, originMx, originMy);
        if (cabin) shapes = [...shapes, cabin];
      }
      for (const shape of shapes) {
        if (!shape.cleared && objectsById.has(shape.key)) matched.add(shape.key);
        const r = shape.ring;
        if (!r || r.length < 6) continue;
        const pts = [];
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (let i = 0; i < r.length; i += 2) {
          const x = projX(originMx + r[i]);
          const y = projY(originMy + r[i + 1]);
          pts.push({ x, y });
          if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
          if (y < by0) by0 = y; if (y > by1) by1 = y;
        }
        const pad = procedural ? CELL_PX * 3 : facePx(shape.tier);
        if (bx1 + pad < minX || bx0 - pad > maxX || by1 + pad < minY || by0 - pad > maxY) continue;
        let object = objectsById.get(shape.key), shared = false;
        if (procedural && !shape.cleared && String(shape.key).startsWith('sb_')) {
          const inside = objects.filter(o => inPoly(pts, projX(o.x), projY(o.y)));
          if (inside.length === 1) object = inside[0];
          shared = inside.length > 1;
          if (shared) {
            if (object) matched.delete(object.id);
            object = null;
          }
        }
        if (object && !shape.cleared) matched.add(object.id);
        const streetFront = shape.key && shape.key === homeId && !shape.cleared
          ? RoadOverlay.streetFront(shape, tx, ty, entry.tileEdgeM, scene.cellM, true) : null;
        draws.push({
          object, shared, pts, south: by1, left: bx0, north: by0, right: bx1, cleared: !!shape.cleared,
          tier: shape.tier, key: shape.key, templeZone: shape.templeZone, templeKind: shape.templeKind,
          streetFront,
          door: shape.door ? { x: projX(originMx + shape.door.x), y: projY(originMy + shape.door.y) } : null,
          seed: seedOf(tx, ty, r, shape.key),
        });
      }
      if (procedural) for (const o of objects) {
        if (matched.has(o.id) || (o.tier === CASTLE && !Houses.isBuildingWreck(scene.save, o))) continue;
        const x = projX(o.x) + (o.footDx || 0) * CELL_PX;
        const y = projY(o.y) + (o.footDy || 0) * CELL_PX;
        const size = Math.max(CELL_PX, Math.min(CELL_PX * 3,
          Math.sqrt(o.area || scene.cellM * scene.cellM) / scene.cellM * CELL_PX));
        if (x + size < minX || x - size > maxX || y + size * 2 < minY || y - size * 2 > maxY) continue;
        const h = size / 2;
        draws.push({
          object: o, key: o.id, tier: o.tier || 9, seed: 0,
          pts: [{ x: x - h, y: y - h }, { x: x + h, y: y - h }, { x: x + h, y: y + h }, { x: x - h, y: y + h }],
          left: x - h, right: x + h, north: y - h, south: y + h
        });
      }
    }

    const interiorCovered = [];
    const room = scene.activeInterior?.();
    if (room?.kind === 'retail' || room?.kind === 'castle') {
      const project = ring => ring.map(p => ({ x: projX(p.x), y: projY(p.y) }));
      const pts = project(room.ring), holes = (room.holes || []).map(project);
      const left = Math.min(...pts.map(p => p.x)), right = Math.max(...pts.map(p => p.x));
      const north = Math.min(...pts.map(p => p.y)), south = Math.max(...pts.map(p => p.y));
      for (let i = draws.length - 1; i >= 0; i--) {
        const d = draws[i], epsilon = 0.1;
        const sameBounds = Math.abs(d.left - left) < epsilon && Math.abs(d.right - right) < epsilon
          && Math.abs(d.north - north) < epsilon && Math.abs(d.south - south) < epsilon;
        const verticesMatch = (a, b) => a.every(p => b.some(q => Math.hypot(p.x - q.x, p.y - q.y) < epsilon));
        if (!d.templeZone && sameBounds && verticesMatch(d.pts, pts) && verticesMatch(pts, d.pts)) {
          if (d.object?.id) interiorCovered.push(d.object.id);
          draws.splice(i, 1);
        }
      }
      draws.push({
        pts, holes, left, right, north, south, key: room.key,
        tier: room.kind === 'castle' ? CASTLE : 9, retail: room.kind === 'retail',
        castleInterior: room.kind === 'castle', seed: 0
      });
    }

    draws.sort((a, b) => (b.cleared - a.cleared) || (a.south - b.south) || (a.left - b.left));
    stage('building overlay plan');
    yield 'planned';
    if (profile) stageAt = performance.now();

    g.clear();
    if (scene.events && !scene._buildingOverlayCleanup) {
      scene._buildingOverlayCleanup = true;
      scene.events.once('shutdown', () => {
        scene._buildingOverlayCleanup = false;
        scene._buildingGeomKey = null;
        scene._buildingGeomTarget = null;
      });
    }
    scene._proceduralBuildings = new Map();
    for (const id of interiorCovered) scene._proceduralBuildings.set(id, { height: 0 });
    scene._fdrCastleLayouts = new Map();
    if (perspective) WallPerspective.begin(scene, 'polygon').alwaysActive = true;
    else if (typeof WallPerspective !== 'undefined') WallPerspective.clear(scene, 'polygon');
    if (fdrCastles) {
      const castles = WallPerspective.begin(scene, 'castles');
      castles.alwaysActive = true;
      castles.perWall = true;
    } else if (typeof WallPerspective !== 'undefined') WallPerspective.clear(scene, 'castles');
    if (lowpoly) BuildingLowPoly.begin(scene);
    else if (typeof BuildingLowPoly !== 'undefined') BuildingLowPoly.clear(scene);
    if (homePrisms) WallPerspective.clear(scene, 'home');

    if (g.texturePhase) g.texturePhase(projX(0), projY(0));

    for (const d of draws) {
      // An occupied hive stands its own sprite on the house's footprint. The
      // footprint itself is the underlying building's flat wreck floor, never
      // a rubble mesh, so the player sees (and taps, building-zone) the whole
      // building under the colony.
      if (d.object && Render.hiveSpec(d.object, scene)) {
        const floor = tuneOf(false)(shadeOf(false)(floorColor(9, false)));
        g.fillPoly(d.pts, floor);
        g.texturePoly?.(d.pts, 9);
        g.blobsPoly?.(d.pts, slimeBlobs(d), d.left, d.north, slimeColor(floor, shadeOf(false)), SLIME_ALPHA);
        continue;
      }
      if (perspective) scene._wallPerspective.polygon.building = {
        key: d.key, footprint: d.pts,
        anchor: { x: (d.left + d.right) / 2, y: (d.north + d.south) / 2 },
      };
      if (d.cleared) { g.fillPoly(d.pts, CLEARED_SHADOW, CLEARED_SHADOW_ALPHA); continue; }
      if (d.templeZone) {
        const active = Temples.isActive(scene.save, d);
        const palette = TempleArt.palette(active, d.templeKind === 'tar', true);
        if (perspective) {
          scene._wallPerspective.polygon.alwaysActive = true;
          WallPerspective.prism(scene, 'polygon', d.pts, -TempleArt.geometry.foundationDepth, 0,
            { face: palette.face }, null, false);
          perspectiveEdges(scene, d, active);
        } else {
          g.fillPoly(d.pts.map(p => ({ x: p.x, y: p.y + TempleArt.geometry.foundationDepth })), palette.face);
        }
        if (g.templePoly) g.templePoly(d.pts, active, d.templeKind === 'tar');
        else { g.fillPoly(d.pts, palette.floor); g.strokePoly(d.pts, OUTLINE_PX, palette.outline); }
        continue;
      }
      let isMine = claimed(d.object?.id || d.key);
      if (d.castleInterior) {
        const style = CastleStyles.renderStyle(d.key, isMine);
        g.fillPoly(d.pts, style.floor, undefined, d.holes);
        g.texturePoly?.(d.pts, style.paving.key, d.holes, style.paving.scale, style.paving.alpha);
        if (homePrisms) {
          if (!homeBegun) {
            const group = WallPerspective.begin(scene, 'home');
            group.alwaysActive = true; homeBegun = true;
          }
          const group = scene._wallPerspective.home;
          group.perWall = true;
          group.building = { key: d.key, footprint: d.pts, anchor: { x: (d.left + d.right) / 2, y: (d.north + d.south) / 2 } };
          const walls = { ...HomeArea.HOUSE, wall: { face: style.wall, top: style.top, dark: style.base } };
          homeWalls(scene, d, walls, true);
          scene._proceduralBuildings.set(d.key, { height: walls.wallPx, interiorHeight: walls.wallPx });
        }
        continue;
      }
      const object = d.object || { kind: 'house', id: d.key, tier: d.tier, ...(d.tier === CASTLE ? { castle: d.key } : {}) };
      const role = !d.object && d.tier === CASTLE && isMine ? null : Houses.displayRole(scene.save, object);
      if (role === 'wreck' && !d.shared && !d.retail && (d.object || procedural || d.tier === CASTLE)) {
        if (procedural && lowpoly) {
          const profile = Render.buildingProfileFor(object, scene);
          const paint = c => tuneOf(false)(shadeOf(false)(c));
          const recipe = BuildingLowPoly.recipeFor('wreck', {
            wall: profile.palette?.wall != null ? paint(profile.palette.wall) : undefined,
            roof: profile.palette?.roof != null ? paint(profile.palette.roof) : undefined
          });
          const model = BuildingLowPoly.add(scene, d.pts, recipe, 'ridge', object.id, doorStreets);
          if (model?.faces?.length) {
            scene._proceduralBuildings.set(object.id, { height: model.height * BuildingLowPoly.LOOK.heightScale });
          }
        } else if (procedural) {
          const floor = tuneOf(false)(shadeOf(false)(floorColor(9, false)));
          g.fillPoly(d.pts, floor);
          g.texturePoly?.(d.pts, 9);
          g.blobsPoly?.(d.pts, slimeBlobs(d), d.left, d.north, slimeColor(floor, shadeOf(false)), SLIME_ALPHA);
        } else if (!d.object) {
          g.wreckPoly?.(d);
        }
        continue;
      }
      if (d.tier === CASTLE && !CastleStyles.get(d.key).guards) {
        isMine = true;
        if (CastleStyles.get(d.key).id === 'ruin') d.castleStyle = 'bastion';
      }
      if (fdrCastles && d.tier === CASTLE && d.key !== scene.save?.starterShopId) {
        const group = scene._wallPerspective.castles;
        group.building = { key: d.key, footprint: d.pts, anchor: { x: (d.left + d.right) / 2, y: (d.north + d.south) / 2 } };
        const model = FDRCastleGeometry.draw(scene, 'castles', d.pts, { family: d.key, active: true, keep: true });
        if (model) {
          scene._fdrCastleLayouts.set(d.key, { ...model, source: 'castles' });
          g.fillPoly(d.pts, model.style.floor);
          const paving = model.style.paving;
          g.texturePoly?.(d.pts, paving.key, [], paving.scale, paving.alpha);
          g.castleShadow?.(model, group.blocks.slice(-model.blocksAdded));
          continue;
        }
      }

      if (d.retail || (d.key && scene.save && d.key === scene.save.starterShopId)) {
        // The pit can be on a different wall when the doorstep was blocked.
        const front = !d.retail && (d.streetFront || scene.save.homeFirepit);
        if (front) d.door = { x: projX(front.x), y: projY(front.y) };
        const inside = d.retail || !!(scene.homeInside && scene.homeInside());
        drawHomeFloor(g, d, GRID, homePrisms || lowpoly);
        let model = null;
        if (lowpoly) {
          const object = d.object || { kind: 'house', id: d.key, tier: 9 };
          const profile = d.retail ? { palette: {} } : Render.buildingProfileFor(object, scene);
          const recipe = BuildingLowPoly.recipeFor('home',
            { wall: profile.palette?.wall, roof: profile.palette?.roof, trim: profile.palette?.trim ?? 0x614534 },
            d.retail ? scene.buildingStoreys : HomeArea.storeys(scene.save));
          recipe.interior = inside;
          // 1- and 2-storey Home both wear the pp_cabin authored skin (double-stacked when storeys === 2).
          recipe.authored = d.retail ? null : authoredRecipe(scene, object, 'home');
          const variant = scene.buildingRoofVariant === 'styles' ? null : scene.buildingRoofVariant || recipe.variant || 'ridge';
          const entrance = d.door ? BuildingLowPoly.ringEdgeNearest(d.pts, d.door) : null;
          model = BuildingLowPoly.add(scene, d.pts, recipe, variant, object.id, doorStreets, entrance);
          if (d.retail) for (const [i, hole] of (d.holes || []).entries()) {
            BuildingLowPoly.add(scene, hole, recipe, variant, `${object.id}:court:${i}`, []);
          }
          if (model?.faces?.length) scene._proceduralBuildings.set(object.id, {
            height: model.height * BuildingLowPoly.LOOK.heightScale,
            interiorHeight: inside ? model.height * BuildingLowPoly.LOOK.heightScale : undefined,
            storeys: d.retail ? recipe.stories : HomeArea.storeys(scene.save),
            wallOutset: model.wallOutset || 0
          });
        }
        if (!model?.faces?.length) {
          if (homePrisms) {
            if (!homeBegun) {
              WallPerspective.begin(scene, 'home');
              scene._wallPerspective.home.alwaysActive = true;
              homeBegun = true;
            }
            scene._wallPerspective.home.building = { key: d.key, footprint: d.pts, anchor: { x: (d.left + d.right) / 2, y: (d.north + d.south) / 2 } };
            scene._wallPerspective.home.perWall = inside || room?.kind === 'retail' || room?.kind === 'castle';
            const homeStyle = d.retail ? HomeArea.HOUSE : { ...HomeArea.HOUSE, wallPx: HomeArea.HOUSE.wallPx * HomeArea.storeys(scene.save) };
            homeWalls(scene, d, homeStyle, inside);
            if (!d.retail) scene._proceduralBuildings.set(d.key, { height: homeStyle.wallPx, interiorHeight: inside ? homeStyle.wallPx : undefined, storeys: HomeArea.storeys(scene.save) });
            if (d.retail) for (const hole of d.holes || []) homeWalls(scene, { ...d, pts: hole, door: null }, HomeArea.HOUSE, true);
          } else if (!inside && typeof HomeArea !== 'undefined') {
            g.fillPoly(d.pts, HomeArea.HOUSE.roof.top);
          }
        }
        continue;
      }
      if (role === 'wizard' && !lowpoly) {
        g.fillPoly(d.pts, tuneOf(isMine)(shadeOf(isMine)(floorColor(d.tier, isMine)))); continue;
      }
      if (role === 'turret') {
        d.tier = CASTLE;
        d.castleStyle = CastleStyles.TURRET_STYLE;
      }
      if (procedural && lowpoly && !d.shared && d.tier === 9) {
        const object = d.object || { kind: 'house', id: d.key, tier: d.tier };
        const profile = Render.buildingProfileFor(object, scene);
        const role = specialtyFor(scene.save, object);
        const paint = c => tuneOf(isMine)(shadeOf(isMine)(c));
        const recipe = BuildingLowPoly.recipeFor(role, {
          wall: profile.palette?.wall != null ? paint(profile.palette.wall) : undefined,
          roof: profile.palette?.roof != null ? paint(profile.palette.roof) : undefined,
          trim: role === 'turret' && profile.palette?.wall != null ? paint(profile.palette.wall) : undefined
        }, Render.buildingStoreysFor(object, scene));
        recipe.authored = authoredRecipe(scene, object, role);
        recipe.trim = paint(recipe.trim);
        const variant = scene.buildingRoofVariant === 'styles' ? null : scene.buildingRoofVariant || recipe.variant || 'ridge';
        const model = BuildingLowPoly.add(scene, d.pts, recipe, variant, object.id, doorStreets);
        if (model?.faces?.length) {
          if (object.id) scene._proceduralBuildings.set(object.id, { height: model.height * BuildingLowPoly.LOOK.heightScale, mountedSign: false });
          continue;
        }
      }
      if (lowpoly && role === 'fort' && typeof AuthoredBuildings !== 'undefined') {
        const recipe = BuildingLowPoly.recipeFor('fort');
        const service = Delivery.fortId(scene.save) === d.object.id ? 'delivery' : 'fort';
        recipe.authored = authoredRecipe(scene, d.object, service);
        const model = BuildingLowPoly.add(scene, d.pts, recipe, null, d.object.id);
        if (model?.faces?.length) scene._proceduralBuildings.set(d.object.id, { height: model.height * BuildingLowPoly.LOOK.heightScale, mountedSign: false });
      }
      const shade = shadeOf(isMine), tune = tuneOf(isMine);
      const style = d.tier === CASTLE ? buildingBackgroundMaterial(CastleStyles.get(d.castleStyle || d.key, isMine)) : null;
      const shaded = style ? style.floor : shade(floorColor(d.tier, isMine));
      const floor = style ? style.floor : tune(shaded);
      const depth = facePx(d.tier);
      if (!perspective) g.fillPoly(d.pts.map((p) => ({ x: p.x, y: p.y + depth })), (style ? style.stone.FACE : tune(shade(faceColor(d.tier, isMine)))));
      g.fillPoly(d.pts, floor);
      if (g.texturePoly) g.texturePoly(d.pts, d.tier);
      if (!isMine && g.blobsPoly) {
        g.blobsPoly(d.pts, slimeBlobs(d), d.left, d.north, tune(slimeColor(shaded, shade)), style ? CASTLE_SLIME_ALPHA : SLIME_ALPHA);
      }
      if (g.gridPoly && d.tier !== CASTLE) g.gridPoly(d.pts, gridInkFor(GRID, floor));
      if (perspective && d.tier === 9) {
        WallPerspective.prism(scene, 'polygon', d.pts, -depth, 0,
          { face: tune(shade(faceColor(d.tier, isMine))) }, null, false);
      }
      if (perspective && d.tier !== 9) {
        perspectiveEdges(scene, d, isMine);
      } else {
        g.strokePoly(d.pts, OUTLINE_PX, style ? style.stone.DARK : tune(dim(shaded, OUTLINE_MUL)));
      }
    }
    stage('building overlay paint');
    if (perspective) scene._wallPerspective.polygon.building = null;
    stage('building overlay finalize');
    if (lowpoly) BuildingLowPoly.update(scene);
    if (fdrCastles) scene._wallPerspective.castles.building = null;
    const wallSources = [];
    if (perspective) wallSources.push('polygon');
    if (fdrCastles) wallSources.push('castles');
    if (homeBegun) wallSources.push('home');
    if (wallSources.length) WallPerspective.finish(scene, wallSources);
    stage('building geometry finalize');
    if (g.commit) {
      g.commit();
      stage('building canvas upload');
    }
  }
  function finishRebuild(steps) {
    let result = steps.next();
    while (!result.done) result = steps.next();
    return result.value;
  }

  function drawHomeFloor(g, d, GRID, walled) {
    const tune = tuneOf(true);
    const tier = d.retail ? 9 : 11;
    const floor = tune(floorColor(tier, true));
    if (!walled && !d.retail) g.fillPoly(d.pts.map((p) => ({ x: p.x, y: p.y + facePx(9) })), tune(faceColor(9, true)));
    g.fillPoly(d.pts, floor, undefined, d.holes);
    if (g.texturePoly) g.texturePoly(d.pts, d.retail ? tier : 'home', d.holes, 1, 1, d.retail ? null : 'grid');
    if (g.gridPoly && !d.retail) g.gridPoly(d.pts, { ...gridInkFor(GRID, floor), ...HomeArea.HOUSE.floorGrid });
    g.strokePoly(d.pts, OUTLINE_PX, tune(dim(floorColor(9, true), OUTLINE_MUL)));
  }
  function homeDoorEdge(points, door) {
    if (!door) return null;
    let best = null;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
      if (!len2) continue;
      const t = Math.max(0, Math.min(1, ((door.x - a.x) * dx + (door.y - a.y) * dy) / len2));
      const px = a.x + dx * t - door.x, py = a.y + dy * t - door.y;
      const dist = px * px + py * py;
      if (!best || dist < best.dist) best = { i, t, dist };
    }
    return best;
  }
  function homeWalls(scene, d, HA, inside) {
    const points = d.pts;
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      area += a.x * b.y - b.x * a.y;
    }
    const winding = Math.sign(area);
    const door = homeDoorEdge(points, d.door);
    const height = HA.wallPx, thickness = HA.thicknessPx;
    const colors = { face: HA.wall.face, top: inside ? HA.wall.top : HA.roof.dark, dark: HA.wall.dark };
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
      if (!length) continue;
      const nx = -dy / length * winding, ny = dx / length * winding;
      const spec = { ax: a.x, ay: a.y, bx: b.x, by: b.y, nx, ny, height, thickness, ...colors };
      if (door && door.i === i) {
        const half = HA.doorCells * CELL_PX / 2 / length;
        const t0 = Math.max(0, door.t - half), t1 = Math.min(1, door.t + half);
        if (t0 > 0) WallPerspective.addSegment(scene, 'home', { ...spec, bx: a.x + dx * t0, by: a.y + dy * t0 });
        if (t1 < 1) WallPerspective.addSegment(scene, 'home', { ...spec, ax: a.x + dx * t1, ay: a.y + dy * t1 });
      } else {
        WallPerspective.addSegment(scene, 'home', spec);
      }
      const previous = points[(i + points.length - 1) % points.length];
      const px = a.x - previous.x, py = a.y - previous.y, plen = Math.hypot(px, py);
      if (plen && (px * dy - py * dx) * winding < 0) {
        WallPerspective.prism(scene, 'home', [a,
          { x: a.x - py / plen * winding * thickness, y: a.y + px / plen * winding * thickness },
          { x: a.x + nx * thickness, y: a.y + ny * thickness }], 0, height, colors);
      }
    }
    if (inside) return;
    const roof = { face: HA.roof.dark, top: HA.roof.top, dark: HA.roof.dark };
    if (points.length !== 4) {
      WallPerspective.prism(scene, 'home', points, height - 2, height, roof, null, true);
      return;
    }
    const [p0, p1, p2, p3] = points;
    const e1 = { x: p1.x - p0.x, y: p1.y - p0.y }, e2 = { x: p2.x - p1.x, y: p2.y - p1.y };
    const along = Math.hypot(e1.x, e1.y) >= Math.hypot(e2.x, e2.y);
    const at = (p, e, t) => ({ x: p.x + e.x * t, y: p.y + e.y * t });
    const halves = along
      ? [[p0, p1, at(p1, e2, 0.5), at(p0, e2, 0.5)], [at(p0, e2, 0.5), at(p1, e2, 0.5), p2, p3]]
      : [[p0, at(p0, e1, 0.5), at(p3, e1, 0.5), p3], [at(p0, e1, 0.5), p1, p2, at(p3, e1, 0.5)]];
    const centreY = (q) => q.reduce((n, p) => n + p.y, 0) / q.length;
    const [far, near] = centreY(halves[0]) <= centreY(halves[1]) ? halves : [halves[1], halves[0]];
    WallPerspective.prism(scene, 'home', far, height - 2, height, { ...roof, top: HA.roof.shade }, null, true);
    WallPerspective.prism(scene, 'home', near, height - 2, height, roof, null, true);
    const half = 1.5 / Math.hypot(along ? e2.x : e1.x, along ? e2.y : e1.y);
    const strip = along
      ? [at(p0, e2, 0.5 - half), at(p1, e2, 0.5 - half), at(p1, e2, 0.5 + half), at(p0, e2, 0.5 + half)]
      : [at(p0, e1, 0.5 - half), at(p0, e1, 0.5 + half), at(p3, e1, 0.5 + half), at(p3, e1, 0.5 - half)];
    WallPerspective.prism(scene, 'home', strip, height, height + HA.ridgePx,
      { face: HA.roof.dark, top: HA.roof.lite, dark: HA.roof.dark }, null, true);
  }

  global.BuildingOverlay = { draw, enabled, setEnabled, specialtyFor };
})(window);
