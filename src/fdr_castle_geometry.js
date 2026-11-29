// Retained square castle meshes. Cel colours and sparse pixel marks share one
// preloaded atlas; rebuilding never reads pixels or tessellates individual bricks.
(function (global) {
  const ATLAS_KEY = 'fdr_castle_atlas';
  const MESH_CACHE_LIMIT = 24, MESH_CACHE_FACES = 32768;
  const WHITE_UV = [[498 / 512, 498 / 512], [502 / 512, 498 / 512], [502 / 512, 502 / 512]];
  function triangle(faces, points, color, normal, material) {
    faces.push({ points: points.map((p, i) => ({ ...p, u: p.u ?? WHITE_UV[i][0], v: p.v ?? WHITE_UV[i][1] })), normal, color, flatColor: color, material });
  }
  function polygon(faces, points, color, normal, material) {
    for (let i = 1; i + 1 < points.length; i++) triangle(faces, [points[0], points[i], points[i + 1]], color, normal, material);
  }
  function build(scene, source, points, options = {}) {
    const group = scene._wallPerspective?.[source];
    if (!group || !scene.textures?.exists(ATLAS_KEY)) return null;
    const style = CastleStyles.renderStyle(options.family || 'citadel', options.active !== false), geometry = style.geometry;
    const layout = FDRCastleLayout.build(points, { ...options, ...geometry, sectionLength: 64 });
    if (!layout) return null;
    const atlas = scene.textures.get(ATLAS_KEY); atlas.setFilter?.(global.Phaser?.Textures?.FilterMode?.NEAREST ?? 1); group.atlas = atlas;
    const start = group.blocks.length, rect = FDRCastleLayout.rect;
    const colors = { face: style.wall, top: style.top, dark: style.base };
    const sideColor = normal => Math.abs(normal.x) > .5 ? style.side : style.wall;
    let massGate = null;

    function prism(ring, bottom, top, support = null, { capped = true, topPoints = ring, material = 'stone', deck = false, capColor = style.top, stoneSlot = style.masonrySlot, growthSeed = null } = {}) {
      if (!WallPerspective.inView(scene, ring, bottom, top)) return null;
      const faces = [], winding = Math.sign(FDRCastleLayout.area(ring));
      if (top > bottom) for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length], aa = topPoints[i], bb = topPoints[(i + 1) % ring.length];
        const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
        if (length < 1e-8) continue;
        const normal = { x: dy / length * winding, y: -dx / length * winding };
        let color = sideColor(normal);
        if (material === 'stone') {
          const gain = style.masonryLightGain * (style.active ? 1 : style.masonryWeatheredCompensation);
          const boost = c => Math.min(255, Math.round(c * gain));
          color = (boost(color >> 16) << 16) | (boost((color >> 8) & 255) << 8) | boost(color & 255);
        }
        const quad = [{ ...a, z: bottom }, { ...b, z: bottom }, { ...bb, z: top }, { ...aa, z: top }];
        if (material === 'stone') {
          const origin = layout.points[0], slot = stoneSlot;
          const growthShift = growthSeed === null ? 0 : ((growthSeed + i) % 4) * 32;
          const phase = ((((a.x - origin.x) * dx + (a.y - origin.y) * dy) / length + growthShift) % 128 + 128) % 128;
          const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t });
          for (let seg = 0; seg < length;) {
            const offset = seg === 0 ? phase : 0;
            const end = length - seg <= 224 - offset ? length : seg + 128 - offset;
            const strip = [lerp(quad[0], quad[1], seg / length), lerp(quad[0], quad[1], end / length),
              lerp(quad[3], quad[2], end / length), lerp(quad[3], quad[2], seg / length)];
            for (const p of strip) {
              const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / length - seg;
              p.u = (slot % 4 * 128 + 8 + (offset + along) / 224 * 112) / 512;
              p.v = (Math.floor(slot / 4) * 128 + 8 + Math.min(1, Math.max(0, 1 - p.z / 64)) * 112) / 512;
            }
            polygon(faces, strip, color, normal, material);
            seg = end;
          }
        } else polygon(faces, quad, color, normal, material);
      }
      if (capped) {
        const minX = Math.min(...topPoints.map(p => p.x)), minY = Math.min(...topPoints.map(p => p.y));
        const coping = bottom > 0 && material === 'stone';
        const crownSeed = Math.abs(Math.round((minX - layout.points[0].x) * 17 + (minY - layout.points[0].y) * 31)) % 7;
        const copingLeft = !style.active && crownSeed < (style.id === 'citadel' ? 1 : 2) ? 418 : 394;
        const a = topPoints[0], b = topPoints[1], length = Math.hypot(b.x - a.x, b.y - a.y);
        const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
        const local = p => ({ u: (p.x - a.x) * ux + (p.y - a.y) * uy, v: -(p.x - a.x) * uy + (p.y - a.y) * ux });
        const coords = coping || deck ? topPoints.map(local) : [];
        const u0 = Math.min(...coords.map(p => p.u)), u1 = Math.max(...coords.map(p => p.u));
        const v0 = Math.min(...coords.map(p => p.v)), v1 = Math.max(...coords.map(p => p.v));
        const uv = p => { const q = local(p); return { u: (copingLeft + (q.u - u0) / (u1 - u0) * 16) / 512, v: (488 + (q.v - v0) / (v1 - v0) * 12) / 512 }; };
        for (const tri of PolygonGeometry.triangulate(topPoints))
          triangle(faces, tri.map(p => ({ ...p, z: top, ...(coping ? uv(p) : deck ? { u: (8 + (local(p).u - u0) / (u1 - u0) * 112) / 512, v: (8 + (local(p).v - v0) / (v1 - v0) * 112) / 512 } : {}) })), capColor, null, material);
      }
      const index = group.blocks.length;
      WallPerspective.prism(scene, source, ring, bottom, top, colors, support, capped, { topPoints, materialFaces: faces });
      if (group.blocks[index]) group.blocks[index].castleGate = massGate;
      return group.blocks[index] || null;
    }

    const supports = layout.points.map((a, i) => {
      const b = layout.points[(i + 1) % layout.points.length], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
      return { x: (a.x + b.x) / 2 - dy / l * 4, y: (a.y + b.y) / 2 + dx / l * 4, order: start + i, castleEdge: i };
    });
    for (const wall of layout.walls) prism(wall.points, 0, geometry.wallHeight, supports[wall.edge]);
    for (const m of layout.merlons) prism(m.points, m.base, m.top, supports[m.edge]);

    function decal(block, a, b, z0, z1, color, material, slot = null, vRange = [0, 1], atlasRect = null) {
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy), normal = { x: dy / l, y: -dx / l };
      const offset = p => ({ x: p.x + normal.x * .08, y: p.y + normal.y * .08 });
      a = offset(a); b = offset(b);
      const quad = [{ ...a, z: z0 }, { ...b, z: z0 }, { ...b, z: z1 }, { ...a, z: z1 }];
      if (slot !== null) for (let i = 0; i < 4; i++) {
        quad[i].u = (slot % 4 * 128 + 8 + ([0, 1, 1, 0][i]) * 112) / 512;
        quad[i].v = (Math.floor(slot / 4) * 128 + 8 + (vRange[0] + [1, 1, 0, 0][i] * (vRange[1] - vRange[0])) * 112) / 512;
      }
      if (atlasRect) for (let i = 0; i < 4; i++) {
        quad[i].u = (atlasRect[0] + [0, 1, 1, 0][i] * atlasRect[2]) / 512;
        quad[i].v = (atlasRect[1] + [1, 1, 0, 0][i] * atlasRect[3]) / 512;
      }
      polygon(block.materialFaces, quad, color, normal, material);
    }
    function feature(block, body, side, width, z0, z1, color, material, shift = 0, slot = null, vRange = [0, 1], atlasRect = null) {
      const a = body[side], b = body[(side + 1) % 4], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
      const cx = (a.x + b.x) / 2 + dx / l * shift, cy = (a.y + b.y) / 2 + dy / l * shift;
      decal(block, { x: cx - dx / l * width / 2, y: cy - dy / l * width / 2 }, { x: cx + dx / l * width / 2, y: cy + dy / l * width / 2 }, z0, z1, color, material, slot, vRange, atlasRect);
    }
    function mass(part, isKeep, index) {
      const { x, y, width: w, depth: h } = part;
      const height = part.height, support = { x, y, order: group.blocks.length };
      const angle = part.angle || 0, c = Math.cos(angle), s = Math.sin(angle);
      const rotate = p => ({ x: x + (p.x - x) * c - (p.y - y) * s, y: y + (p.x - x) * s + (p.y - y) * c });
      const body = part.points;
      const crownRect = (cx, cy, width, depth) => rect(cx, cy, width, depth).map(rotate);
      massGate = { points: body, bottom: 0, top: height };
      const roofRise = geometry.roofHeight ? geometry.roofHeight * Math.min(w, h) / geometry.towerWidth : 0;
      part.crownHeight = height + (roofRise || geometry.merlonHeight);
      const shaft = prism(body, 0, height, support, { deck: !geometry.roofHeight, capColor: geometry.roofHeight ? (style.active ? style.roofSide : style.door) : style.deck, stoneSlot: style.towerMasonrySlot, growthSeed: style.active ? null : index });
      if (!shaft) { massGate = null; return; }
      if (geometry.roofHeight) {
        const peak = { x, y, z: height + roofRise };
        for (let i = 0; i < 4; i++) {
          const a = body[i], b = body[(i + 1) % 4], color = [style.roofBack, style.roof, style.roofSide, style.roofLight][i];
          triangle(shaft.materialFaces, [{ ...a, z: height, u: 8 / 512, v: 376 / 512 },
            { ...b, z: height, u: 120 / 512, v: 376 / 512 }, { ...peak, u: 64 / 512, v: 264 / 512 }], color, null, 'roof');
        }
      } else {
        const pitch = geometry.merlonPitch, tooth = geometry.merlonWidth, depth = 8;
        const row = (span, place) => {
          const count = Math.max(0, Math.floor((span - tooth) / pitch) + 1);
          for (let j = 0; j < count; j++) {
            const at = (j - (count - 1) / 2) * pitch;
            prism(place(at), height, height + geometry.merlonHeight, support);
          }
        };
        for (const side of [-1, 1]) {
          row(w, at => crownRect(x + at, y + side * (h / 2 - depth / 2), tooth, depth));
          row(h - depth * 2, at => crownRect(x + side * (w / 2 - depth / 2), y + at, depth, tooth));
        }
      }
      if (isKeep) {
        const width = Math.min(22, w - 12), doorHeight = Math.min(25, height - 8);
        if (style.id === 'archive') feature(shaft, body, 2, width, 0, doorHeight, style.top, 'door', 0, 5);
        else feature(shaft, body, 2, w - 8, 0, height - 4, 0xffffff, 'door', 0, null, [0, 1],
          [268 + (style.active ? 56 : 0), 12 + (style.id === 'bastion' ? 56 : 0), 48, 48]);
        feature(shaft, body, 2, 1, 0, doorHeight - 3, (style.door & 0xfefefe) >> 1, 'door-seam');
        for (const shift of [-3, 3]) feature(shaft, body, 2, 2, doorHeight * .43, doorHeight * .43 + 2, style.top, 'door-handle', shift);
      } else for (let side = 0; side < 4; side++) {
        const archive = style.id === 'archive', bastion = style.id === 'bastion';
        feature(shaft, body, side, 4, archive ? 4 : bastion ? height - 9 : height * .43, archive ? height - 4 : bastion ? height - 3 : height * .43 + 10,
          style.door, 'window', bastion || archive ? 0 : 4, 7, archive ? [0, 1] : [0, .4]);
        if (style.id !== 'archive') {
          const shift = bastion ? 0 : -7, top = height - (bastion ? 10 : 4), markCenter = top - 7;
          feature(shaft, body, side, 10, 6, top, style.accent, 'banner', shift, 15, [0, .8]);
          feature(shaft, body, side, 6, markCenter - 3, markCenter + 3, style.heraldry, 'banner-mark', shift, style.id === 'citadel' ? 1 : 6);
        }
      }
      massGate = null;
    }

    layout.towers.forEach((t, i) => mass(t, false, i));
    if (layout.keep) mass(layout.keep, true, 0);
    const footprints = [layout.points, ...layout.towers.map(t => t.points)].flat();
    const bounds = { left: Math.min(...footprints.map(p => p.x)), right: Math.max(...footprints.map(p => p.x)), top: Math.min(...footprints.map(p => p.y)), bottom: Math.max(...footprints.map(p => p.y)) };
    const height = Math.max(geometry.wallHeight + geometry.merlonHeight, ...layout.towers.map(t => t.crownHeight || t.height + geometry.roofHeight), layout.keep ? (layout.keep.crownHeight || layout.keep.height + geometry.roofHeight) : 0);
    return { layout, footprint: layout.points, bounds, height, blocksAdded: group.blocks.length - start, source, family: style.id, active: style.active, style };
  }

  function cacheFor(scene) {
    if (scene._fdrCastleMeshCache) return scene._fdrCastleMeshCache;
    const cache = { entries: new Map(), faces: 0, hits: 0, misses: 0 };
    scene._fdrCastleMeshCache = cache;
    scene.events?.once('shutdown', () => { cache.entries.clear(); cache.faces = 0; scene._fdrCastleMeshCache = null; });
    return cache;
  }

  function draw(scene, source, points, options = {}) {
    const group = scene._wallPerspective?.[source];
    if (!group || !scene.textures?.exists(ATLAS_KEY) || !Array.isArray(points) || points.length < 3
      || points.length > FDRCastleLayout.LIMITS.vertices || !points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
    const cacheSpan = scene.viewSize > 0 && Number.isFinite(scene.viewSize) ? scene.viewSize * 2 : 1024;
    const width = Math.max(...points.map(p => p.x)) - Math.min(...points.map(p => p.x));
    const height = Math.max(...points.map(p => p.y)) - Math.min(...points.map(p => p.y));
    if (Math.max(width, height) > cacheSpan) return build(scene, source, points, options);
    const origin = points[0], local = points.map(p => ({ x: p.x - origin.x, y: p.y - origin.y }));
    const style = CastleStyles.renderStyle(options.family || 'citadel', options.active !== false);
    const key = JSON.stringify([local.map(p => [+p.x.toFixed(9), +p.y.toFixed(9)]), options.keep !== false, style]);
    const cache = cacheFor(scene);
    let entry = cache.entries.get(key);
    if (entry) { cache.hits++; cache.entries.delete(key); cache.entries.set(key, entry); }
    else {
      cache.misses++;
      const templateGroup = { blocks: [] };
      const templateScene = { textures: scene.textures, _wallPerspective: { [source]: templateGroup } };
      const model = build(templateScene, source, local, options);
      if (!model) return null;
      const faces = templateGroup.blocks.reduce((n, b) => n + b.materialFaces.length, 0);
      entry = { model, blocks: templateGroup.blocks, faces };
      if (faces <= MESH_CACHE_FACES) {
        while (cache.entries.size && (cache.entries.size >= MESH_CACHE_LIMIT || cache.faces + faces > MESH_CACHE_FACES)) {
          const oldest = cache.entries.keys().next().value;
          cache.faces -= cache.entries.get(oldest).faces; cache.entries.delete(oldest);
        }
        cache.entries.set(key, entry); cache.faces += faces;
      }
    }
    const atlas = scene.textures.get(ATLAS_KEY); atlas.setFilter?.(global.Phaser?.Textures?.FilterMode?.NEAREST ?? 1); group.atlas = atlas;
    const dx = origin.x, dy = origin.y, ring = p => p.map(v => ({ x: v.x + dx, y: v.y + dy }));
    const start = group.blocks.length, supports = new Map(), gates = new Map();
    for (const block of entry.blocks) {
      const gate = block.castleGate;
      if (gate) {
        if (!gates.has(gate)) gates.set(gate, WallPerspective.inView(scene, ring(gate.points), gate.bottom, gate.top));
        if (!gates.get(gate)) continue;
      }
      const pts = ring(block.points);
      if (!WallPerspective.inView(scene, pts, block.bottom, block.top)) continue;
      let support = supports.get(block.support);
      if (!support) {
        support = { x: block.support.x + dx, y: block.support.y + dy,
          order: block.support.castleEdge == null ? group.blocks.length : start + block.support.castleEdge };
        supports.set(block.support, support);
      }
      const materialFaces = block.materialFaces.map(face => ({ normal: face.normal, color: face.color, flatColor: face.flatColor, material: face.material,
        points: face.points.map(p => ({ x: p.x + dx, y: p.y + dy, z: p.z, u: p.u, v: p.v })) }));
      WallPerspective.prism(scene, source, pts, block.bottom, block.top, block.colors, support, block.capped,
        { topPoints: block.topPoints === block.points ? pts : ring(block.topPoints), materialFaces });
    }
    const model = entry.model, layout = FDRCastleLayout.translate(model.layout, dx, dy), box = model.bounds;
    return { ...model, layout, footprint: layout.points, bounds: { left: box.left + dx, right: box.right + dx, top: box.top + dy, bottom: box.bottom + dy },
      blocksAdded: group.blocks.length - start, source, style };
  }

  global.FDRCastleGeometry = { ATLAS_KEY, draw, MESH_CACHE_LIMIT, MESH_CACHE_FACES };
})(globalThis);
