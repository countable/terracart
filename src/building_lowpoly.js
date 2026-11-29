// Retained, textured architecture (WebGL). Only camera projection changes on rotation.
// Roofs use authored planes clipped to the exact footprint, not a sampled grid.
(function (global) {
  const FLOOR_HEIGHT = 15.6, DETAIL_SCALE = .65, EAVE_RISE = 2.5, ROOF_OVERHANG = 5;
  const BAY = 39, DOOR_CENTRE = 253.5, PLAIN_CENTRE = 60.5;
  const wallStart = (span, entrance) => entrance ? DOOR_CENTRE - span / 2 : PLAIN_CENTRE + 2 * BAY * Math.ceil((span / 2 - PLAIN_CENTRE) / (2 * BAY)) - span / 2;
  const bayAt = t => Math.floor((t - 2) / BAY), windowBay = k => ((k % 2) + 2) % 2 === 0;
  function cornerBays(polys, [lo, hi], cut) {
    const k0 = bayAt(lo + 1e-6), k1 = bayAt(hi - 1e-6), shift = (poly, d) => poly.map(p => ({ ...p, tu: p.tu + d }));
    const cutLeft = lo > 2 + BAY * k0 + 1, cutRight = hi < 2 + BAY * k1 + BAY - 1;
    if (k0 === k1) return windowBay(k0) && (cutLeft || cutRight) ? polys.map(p => shift(p, BAY)) : polys;
    const split = (polys, bound, side) => polys.flatMap(poly => {
      const l = cut(poly, 'tu', bound, -1), r = cut(poly, 'tu', bound, 1);
      return [l.length >= 3 ? (side < 0 ? shift(l, BAY) : l) : null, r.length >= 3 ? (side > 0 ? shift(r, -BAY) : r) : null].filter(Boolean);
    });
    if (windowBay(k0) && cutLeft) polys = split(polys, 2 + BAY * (k0 + 1), -1);
    if (windowBay(k1) && cutRight) polys = split(polys, 2 + BAY * k1, 1);
    return polys;
  }

  const LOOK = {
    heightScale: 1, inkPx: 1, wallThickness: 2.8, ink: 0x2a2229, textured: true,
    eaveBand: 4.5, eaveShade: .5, flatRim: 1.75, flatShade: 4.5,
    chimney: { radius: 4.4, cap: 5.8, mouth: 3.4, above: 6.5, rise: 3.5, capHeight: 1.1, sides: 0xd9c9b8, capColor: 0x9c8f84, mouthColor: 0x2a2229 },
    wreck: { tint: 0xffffff, roofTint: 0xffffff, debris: 0x898675, beam: 0x797d70, top: 0xa19c83, highlight: 0xb0aa92, shadow: 0x85816d, mortar: 0xa19c83, cap: 0xd6d6d6, ink: 0x000000 }
  };
  const WRECK_INSIDE_LIGHT = .7;
  const WRECK_BORDER = { color: 0x413b32, alpha: .72, width: 5, period: 64, maskX: 400, maskY: 136 };
  const mix = (a, b, t) => { const c = i => Math.round(((a >> i) & 255) * (1 - t) + ((b >> i) & 255) * t); return (c(16) << 16) | (c(8) << 8) | c(0); };
  const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

  const ROLES = {
    plain: { material: 'plaster', roofMaterial: 'clay', stories: 1, wall: 0xd4c8ac, roof: 0x857e9a },
    home: { material: 'plaster', roofMaterial: 'boards', stories: 1, variant: 'ridge', wall: 0xd4c8ac, roof: 0x857e9a },
    workshop: { material: 'timber', roofMaterial: 'slate', stories: 1, variant: 'ridge', wall: 0xd4cdb4, roof: 0x709b9a },
    blacksmith: { material: 'stone', roofMaterial: 'slate', stories: 1, smoke: true, chimneyFlare: 1.12, wall: 0xa96e59, roof: 0x687a83 },
    trader: { material: 'plaster', roofMaterial: 'flat', stories: 2, wall: 0xd4c8ac, roof: 0x857e9a },
    shop: { material: 'plaster', roofMaterial: 'flat', stories: 2, wall: 0xd4c8ac, roof: 0x857e9a },
    seed: { material: 'plaster', roofMaterial: 'thatch', stories: 1, wall: 0xc39870, roof: 0xcda77e },
    supply: { material: 'timber', roofMaterial: 'flat', stories: 2, variant: 'flat', wall: 0xd4cdb4, roof: 0x709b9a },
    potion: { material: 'plaster', roofMaterial: 'clay', stories: 2, variant: 'inset', wall: 0xc6a17a, roof: 0xcfa55f },
    relic: { material: 'timber', roofMaterial: 'redtile', stories: 1, variant: 'inset', wall: 0xc6a17a, roof: 0xcfa55f },
    pet: { material: 'timber', roofMaterial: 'thatch', stories: 1, wall: 0xd8c6a1, roof: 0x567e83 },
    book: { material: 'brick', roofMaterial: 'clay', stories: 2, wall: 0xd8c6a1, roof: 0x567e83 },
    wizard: { material: 'stone', roofMaterial: 'copper', stories: 4, wall: 0xc6a17a, roof: 0xcfa55f },
    fort: { material: 'stone', roofMaterial: 'slate', stories: 1, variant: 'flat', wall: 0x9b9e91, roof: 0xb6b6a2 },
    turret: { material: 'stone', roofMaterial: 'slate', stories: 1, wall: 0x9b9e91, roof: 0xb6b6a2 },
    wreck: { material: 'timber', roofMaterial: 'slate', stories: 1, shape: 'wreck', wall: 0xa98c73, roof: 0x9d826a },
  };
  function recipeFor(role, palette = {}, stories) {
    const spec = ROLES[role] || ROLES.plain;
    const recipe = {
      ...spec, role, body: palette.wall ?? spec.wall, roof: palette.roof ?? spec.roof,
      trim: palette.trim ?? 0x614534, stories: stories || spec.stories
    };
    if (role === 'wreck') {
      const char = (c, k) => ((Math.round((c >> 16) * k) << 16) | (Math.round(((c >> 8) & 255) * k) << 8) | Math.round((c & 255) * k));
      recipe.body = char(recipe.body, .65); recipe.roof = char(recipe.roof, .82);
    }
    return recipe;
  }

  const cross = PolygonGeometry.cross;
  function triangulate(input) {
    const ring = input.map(p => ({ ...p }));
    PolygonGeometry.ensureCCW(ring);
    PolygonGeometry.removeCollinear(ring);
    return { ring, triangles: PolygonGeometry.triangulate(ring) };
  }

  const value = (plane, p) => plane.x * p.x + plane.y * p.y + plane.c;
  function clip(poly, plane) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], da = value(plane, a), db = value(plane, b);
      if (da >= -1e-8) out.push(a);
      if ((da < -1e-8 && db > 1e-8) || (da > 1e-8 && db < -1e-8)) {
        const t = da / (da - db); out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    return out;
  }
  function boundaryLoops(tris) {
    const key = p => p.x.toFixed(3) + ',' + p.y.toFixed(3), edges = new Map();
    for (const t of tris) for (let i = 0; i < 3; i++) {
      const a = t[i], b = t[(i + 1) % 3], k = key(a) + '|' + key(b), rk = key(b) + '|' + key(a);
      if (edges.has(rk)) edges.delete(rk); else edges.set(k, [a, b]);
    }
    const next = new Map(); for (const [a, b] of edges.values()) next.set(key(a), { a, b });
    const loops = [], used = new Set();
    for (const start of next.keys()) {
      if (used.has(start)) continue;
      const loop = []; let k = start;
      while (k && !used.has(k)) { used.add(k); const e = next.get(k); if (!e) break; loop.push({ x: e.a.x, y: e.a.y }); k = key(e.b); }
      if (loop.length >= 3) loops.push(loop);
    }
    return loops;
  }
  function flatBands(ring, z, add, faces) {
    ring = PolygonGeometry.ensureCCW(ring.slice());
    const band = (outer, inner, flag, layer) => outer.forEach((a, i) => {
      const b = outer[(i + 1) % outer.length], c = inner[(i + 1) % outer.length], d = inner[i];
      for (const tri of [[a, b, c], [a, c, d]]) {
        add(tri.map(p => ({ x: p.x, y: p.y, z: z + .01, u: 0, v: 0 })), 'trim', 1);
        Object.assign(faces.at(-1), { [flag]: true, layer, inkGroup: 1 });
      }
    });
    const rim = PolygonGeometry.offsetRing(ring, LOOK.flatRim, 2);
    const shade = rim && PolygonGeometry.offsetRing(ring, LOOK.flatShade, 2);
    if (rim && rim.length === ring.length) band(ring, rim, 'rim', z - .004);
    if (shade && shade.length === ring.length) band(rim, shade, 'rimShade', z - .005);
  }

  function buildGeometry(input, variant = 'ridge', height = 29, overhang = 0, chimneys = null, entrance = null, roofRise = 14) {
    const { ring, triangles } = triangulate(input);
    if (!triangles.length) return { ring, faces: [], roofTriangles: 0, wallTriangles: 0 };
    let edge = 0, length = 0;
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], d = Math.hypot(q.x - p.x, q.y - p.y); if (d > length) { length = d; edge = i; } });
    const a = ring[edge], b = ring[(edge + 1) % ring.length], ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
    let roofRing = ring, actualOverhang = 0;
    if (overhang && variant !== 'flat') {
      const pointSegment = (p, a, b) => {
        const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
        return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
      };
      const clearance = (loop, i, j) => {
        const a = loop[i], b = loop[(i + 1) % loop.length], c = loop[j], e = loop[(j + 1) % loop.length];
        return Math.min(pointSegment(a, c, e), pointSegment(b, c, e), pointSegment(c, a, b), pointSegment(e, a, b));
      };
      const reach = overhang * 20, boxes = ring.map((a, i) => {
        const b = ring[(i + 1) % ring.length];
        return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
      });
      const gaps = [];
      for (let i = 0; i < ring.length; i++) for (let j = i + 2; j < ring.length; j++) if (i !== 0 || j !== ring.length - 1) {
        const a = boxes[i], b = boxes[j];
        if (Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom)) > reach) continue;
        const width = clearance(ring, i, j); if (width > 1e-6 && width <= reach) gaps.push([i, j, width]);
      }
      for (let d = overhang; d >= .25; d /= 2) {
        const expanded = PolygonGeometry.offsetRing(ring, -d);
        const keepsReturns = expanded && expanded.every((p, i) => {
          const q = expanded[(i + 1) % expanded.length], a = ring[i], b = ring[(i + 1) % ring.length];
          return Math.hypot(q.x - p.x, q.y - p.y) >= Math.hypot(b.x - a.x, b.y - a.y) * .5;
        }) && gaps.every(([i, j, width]) => clearance(expanded, i, j) >= width * .5 - 1e-7);
        if (keepsReturns) { roofRing = expanded; actualOverhang = d; break; }
      }
    }
    const roofTris = triangulate(roofRing).triangles;
    const axes = [{ x: ux, y: uy }, { x: -uy, y: ux }], bounds = axes.map(v => {
      const values = roofRing.map(p => p.x * v.x + p.y * v.y); return [Math.min(...values), Math.max(...values)];
    });
    const planes = [], pitch = variant === 'shallow' ? .18 : .42;
    const addAxis = i => { const v = axes[i], [lo, hi] = bounds[i]; planes.push({ x: v.x * pitch, y: v.y * pitch, c: -lo * pitch }, { x: -v.x * pitch, y: -v.y * pitch, c: hi * pitch }); };
    if (variant !== 'flat') { addAxis(1); if (variant === 'inset') addAxis(0); }
    planes.push({ x: 0, y: 0, c: variant === 'flat' ? 0 : variant === 'inset' ? 4 : variant === 'shallow' ? 2.5 : roofRise });
    const roofZ = p => height + Math.max(0, Math.min(...planes.map(v => value(v, p))));
    const roofV = p => {
      const t = -p.x * uy + p.y * ux - bounds[1][0];
      if (variant !== 'ridge' && variant !== 'shallow') return t;
      const width = bounds[1][1] - bounds[1][0], run = Math.min(width / 2, planes.at(-1).c / pitch), flat = width - 2 * run;
      return Math.min(t, run) * Math.hypot(1, pitch) + Math.max(0, Math.min(t - run, flat)) + Math.max(0, t - run - flat) * Math.hypot(1, pitch);
    };
    const faces = [];
    const add = (points, kind, light = 1) => { if (Math.abs(cross(...points)) < 1e-8 && kind === 'roof') return; faces.push({ points, kind, light, layer: kind === 'roof' ? 2 : kind === 'trim' ? 1 : 0 }); };
    const planePolys = [];
    for (const tri of roofTris) for (let i = 0; i < planes.length; i++) {
      let poly = tri;
      for (let j = 0; j < planes.length && poly.length; j++) if (i !== j) { const p = planes[i], q = planes[j]; poly = clip(poly, { x: q.x - p.x, y: q.y - p.y, c: q.c - p.c }); }
      if (poly.length < 3) continue;
      planePolys.push({ i, poly });
      const light = Math.max(.48, Math.min(1, .80 - planes[i].x * .65 - planes[i].y * .80));
      const flatCap = variant === 'inset' && i === planes.length - 1;
      let uv = p => ({ u: p.x * ux + p.y * uy - bounds[0][0], v: roofV(p) });
      const slope = i < planes.length - 1 ? i : flatCap ? -1 : 0;
      if (slope >= 0) {
        const n = { x: planes[slope].x / pitch, y: planes[slope].y / pitch }, t = { x: -n.y, y: n.x }, rise = Math.hypot(1, pitch);
        const hi = Math.max(...roofRing.map(p => p.x * n.x + p.y * n.y)), ulo = Math.min(...roofRing.map(p => p.x * t.x + p.y * t.y));
        uv = p => ({ u: p.x * t.x + p.y * t.y - ulo, v: (hi - p.x * n.x - p.y * n.y) * rise });
      }
      for (let j = 1; j < poly.length - 1; j++) {
        add([poly[0], poly[j], poly[j + 1]].map(p => ({ ...p, z: roofZ(p), ...uv(p) })), 'roof', flatCap ? 1 : light);
        if (flatCap) Object.assign(faces.at(-1), { solid: true, tileCap: true, inkGroup: 1, layer: 2.2 });
      }
    }
    if (variant === 'inset') {
      const cap = faces.filter(f => f.solid);
      for (const loop of boundaryLoops(cap.map(f => f.points))) flatBands(loop, height + planes.at(-1).c, add, faces);
    }
    const roofTriangles = faces.length;
    let entranceEdge = entrance != null && entrance >= 0 && entrance < ring.length ? entrance : edge;
    if (entrance == null) ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length], a = ring[entranceEdge], b = ring[(entranceEdge + 1) % ring.length];
      if (Math.hypot(q.x - p.x, q.y - p.y) >= length - .001 && p.y + q.y > a.y + b.y) entranceEdge = i;
    });
    function roofCuts(a, b) {
      const cuts = [0, 1];
      for (let j = 0; j < planes.length; j++) for (let k = j + 1; k < planes.length; k++) {
        const da = value(planes[j], a) - value(planes[k], a), db = value(planes[j], b) - value(planes[k], b), t = da / (da - db);
        if (t > 1e-7 && t < 1 - 1e-7) cuts.push(t);
      }
      cuts.sort((a, b) => a - b);
      const unique = cuts.filter((t, i) => !i || t - cuts[i - 1] > 1e-7);
      const z = t => roofZ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      return unique.filter((t, i) => !i || i === unique.length - 1 ||
        Math.abs((z(t) - z(unique[i - 1])) / (t - unique[i - 1]) - (z(unique[i + 1]) - z(t)) / (unique[i + 1] - t)) > 1e-5);
    }
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], cuts = roofCuts(a, b), length = Math.hypot(b.x - a.x, b.y - a.y);
      const span = length / DETAIL_SCALE, start = wallStart(span, i === entranceEdge);
      const outline = [{ x: 0, y: 0 }, { x: length, y: 0 }, ...cuts.slice().reverse().map(t => ({ x: t * length, y: roofZ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }) }))];
      for (const tri of triangulate(outline).triangles) {
        add(tri.map(p => ({
          x: a.x + (b.x - a.x) * p.x / length, y: a.y + (b.y - a.y) * p.x / length, z: p.y,
          u: start + p.x / DETAIL_SCALE, v: height + 28 - p.y
        })), 'wall');
        Object.assign(faces.at(-1), { wallDirection: { x: b.x - a.x, y: b.y - a.y }, wallSpan: [start, start + span] });
      }
    });
    if (variant === 'flat') {
      for (const f of faces) if (f.kind === 'roof') { f.solid = true; f.light = 1; f.inkGroup = 1; }
      flatBands(ring, height, add, faces);
    }
    const wallTriangles = faces.length - roofTriangles;
    if (actualOverhang) roofRing.forEach((a, i) => {
      const b = roofRing[(i + 1) % roofRing.length], cuts = roofCuts(a, b);
      for (let j = 1; j < cuts.length; j++) {
        const p = t => { const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t; return { x, y, z: roofZ({ x, y }), u: 0, v: 0 }; };
        const up = p(cuts[j - 1]), uq = p(cuts[j]), lo = { ...up, z: up.z - 2.8 }, hi = { ...uq, z: uq.z - 2.8 };
        add([lo, hi, uq], 'trim', .6); add([lo, uq, up], 'trim', .6);
      }
    });
    const lines = new Map();
    for (const { i, poly } of planePolys) poly.forEach((a, k) => {
      const b = poly[(k + 1) % poly.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1) return;
      for (let j = 0; j < planes.length; j++) if (j !== i && [a, b].every(p => Math.abs(value(planes[i], p) - value(planes[j], p)) < 1e-6)
        && roofZ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) - height > .5) {
        const key = Math.min(i, j) + ':' + Math.max(i, j);
        if (!lines.has(key)) lines.set(key, { o: a, d: { x: b.x - a.x, y: b.y - a.y }, spans: [] });
        const line = lines.get(key), len = Math.hypot(line.d.x, line.d.y), t = p => ((p.x - line.o.x) * line.d.x + (p.y - line.o.y) * line.d.y) / len;
        line.spans.push([Math.min(t(a), t(b)), Math.max(t(a), t(b))]);
      }
    });
    const beam = (quad, light) => {
      for (const tri of [[quad[0], quad[1], quad[2]], [quad[0], quad[2], quad[3]], [quad[2], quad[1], quad[0]], [quad[3], quad[2], quad[0]]]) {
        add(tri.map(p => ({ ...p, u: 0, v: 0 })), 'trim', light); Object.assign(faces.at(-1), { layer: 2.5, beam: true });
      }
    };
    let chimneyAt = null, chimneyLength = 0, chimneyLine = null; const chimneyMouths = [];
    for (const line of lines.values()) {
      const len = Math.hypot(line.d.x, line.d.y), dx = line.d.x / len, dy = line.d.y / len, merged = [];
      for (const span of line.spans.sort((a, b) => a[0] - b[0])) if (merged.length && span[0] <= merged.at(-1)[1] + 1e-6) merged.at(-1)[1] = Math.max(merged.at(-1)[1], span[1]); else merged.push([...span]);
      for (const [t0, t1] of merged) {
        const at = (t, side) => { const x = line.o.x + dx * t - dy * side * 1.6, y = line.o.y + dy * t + dx * side * 1.6; return { x, y, z: roofZ({ x, y }) + (side ? 0 : 1) }; };
        beam([at(t0, -1), at(t1, -1), at(t1, 0), at(t0, 0)], 1); beam([at(t0, 0), at(t1, 0), at(t1, 1), at(t0, 1)], .6);
        const level = Math.abs(at(t0, 0).z - at(t1, 0).z) < 1e-3;
        if (level && t1 - t0 > chimneyLength && (variant === 'ridge' || variant === 'shallow')) { chimneyLength = t1 - t0; chimneyAt = at(t0 + (t1 - t0) * .28, 0); chimneyLine = { at, t0, t1 }; }
      }
    }
    if (chimneyAt && chimneyLength > 24) {
      const count = chimneys?.count || 1, scale = chimneys?.scale || 1, C = LOOK.chimney;
      const stack = (c, column) => {
        const corners = rr => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ x: c.x + (ux * sx - uy * sy) * rr, y: c.y + (uy * sx + ux * sy) * rr }));
        const top = c.z + C.above + C.rise * scale, capZ = top - C.capHeight * scale, body = corners((chimneys?.flare ? C.cap * chimneys.flare : C.radius) * scale), lo = Math.min(...body.map(roofZ)) - 1;
        const box = (ring, z0, z1, kind, color, layer, textured, upper = ring) => ring.forEach((a, k) => {
          const b = ring[(k + 1) % 4];
          const uv = p => textured ? { u: 4 + column * 40 + k * 10 + Math.hypot(p.x - a.x, p.y - a.y) / DETAIL_SCALE, v: 105 + (z1 - p.z) / DETAIL_SCALE } : { u: 0, v: 0 };
          for (const tri of [[{ ...a, z: z0 }, { ...b, z: z0 }, { ...upper[(k + 1) % 4], z: z1 }], [{ ...a, z: z0 }, { ...upper[(k + 1) % 4], z: z1 }, { ...upper[k], z: z1 }]]) {
            add(tri.map(p => ({ ...p, ...uv(p) })), kind, 1); Object.assign(faces.at(-1), { color, wallDirection: { x: b.x - a.x, y: b.y - a.y }, layer, chimney: true, inkGroup: 2, rawUV: textured || undefined });
          }
        });
        box(body, lo, capZ, 'wall', C.sides, 2.6, true, chimneys?.flare ? corners(C.cap * scale) : body);
        const cap = corners(C.cap * scale); box(cap, capZ, top, 'trim', C.capColor, 2.62, false);
        for (const tri of [[0, 1, 2], [0, 2, 3]]) { add(tri.map(k => ({ ...cap[k], z: top, u: 0, v: 0 })), 'trim', 1); Object.assign(faces.at(-1), { color: C.capColor, layer: 2.7, chimney: true, inkGroup: 2 }); }
        const mouth = corners(C.mouth * scale);
        for (const tri of [[0, 1, 2], [0, 2, 3]]) { add(tri.map(k => ({ ...mouth[k], z: top + .01, u: 0, v: 0 })), 'trim', 1); Object.assign(faces.at(-1), { color: C.mouthColor, layer: 2.71, chimney: true, inkGroup: 2 }); }
        chimneyMouths.push({ x: c.x, y: c.y, z: top });
      };
      (count > 1 ? [.26, .74] : [.28]).forEach((t, i) => stack(chimneyLine.at(chimneyLine.t0 + (chimneyLine.t1 - chimneyLine.t0) * t, 0), i));
    }
    return { ring, roofRing, actualOverhang, faces, roofTriangles, wallTriangles, trimTriangles: faces.length - roofTriangles - wallTriangles, height, roofZ, ridge: { x: ux, y: uy }, chimneyMouths, entranceEdge };
  }

  const meshCache = new Map();
  function cachePut(cache, key, value, limit = 96) {
    if (cache.size >= limit) cache.delete(cache.keys().next().value);
    cache.set(key, value); return value;
  }
  function geometry(input, variant = 'ridge', height = 29, overhang = 0, chimneys = null, entrance = null, roofRise = 14) {
    const key = variant + ':' + roofRise + ':' + height + ':' + overhang + ':' + (chimneys ? chimneys.count + 'x' + chimneys.scale + 'x' + (chimneys.flare || 0) : '') + ':' + (entrance ?? '') + ':' + input.map(p => p.x.toFixed(4) + ',' + p.y.toFixed(4)).join(';');
    if (meshCache.has(key)) return meshCache.get(key);
    return cachePut(meshCache, key, buildGeometry(input, variant, height, overhang, chimneys, entrance, roofRise));
  }

  function interiorGeometry(base, thickness) {
    const key = 'interior:' + thickness + ':' + JSON.stringify(base.faces, (k, v) => k === 'texture' || k === 'projected' || k === 'support' ? undefined : v);
    if (meshCache.has(key)) return meshCache.get(key);
    const H = base.authored ? base.eaveHeight ?? base.height : base.height, ring = base.ring, faces = [];
    const edgeOf = pts => {
      const m = { x: pts.reduce((t, p) => t + p.x, 0) / pts.length, y: pts.reduce((t, p) => t + p.y, 0) / pts.length };
      let best = 0, bestD = Infinity;
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((m.x - a.x) * dx + (m.y - a.y) * dy) / l2)), d = Math.hypot(m.x - (a.x + dx * t), m.y - (a.y + dy * t));
        if (d < bestD) { bestD = d; best = i; }
      });
      return best;
    };
    const cutZ = (poly, bound) => {
      const out = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length], da = bound - a.z, db = bound - b.z;
        if (da >= -1e-8) out.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db), p = {};
          for (const k of ['x', 'y', 'z', 'u', 'v', 'tu', 'tv']) if (a[k] !== undefined) p[k] = a[k] + (b[k] - a[k]) * t;
          out.push(p);
        }
      });
      return out;
    };
    const outer = PolygonGeometry.offsetRing(ring, -thickness);
    const shell = outer || ring;
    const winding = Math.sign(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p.x * q.y - q.x * p.y; }, 0)) || 1;
    for (const f of base.faces) {
      if (f.kind !== 'wall' || f.chimney) continue;
      const poly = cutZ(f.points, H), edge = edgeOf(f.points), a = ring[edge], b = ring[(edge + 1) % ring.length];
      const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy || 1, len = Math.sqrt(len2);
      const nx = dy / len * winding, ny = -dx / len * winding;
      const clear = p => (p.x - a.x) * nx + (p.y - a.y) * ny;
      const move = p => {
        const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, c = clear(p);
        return { ...p, x: shell[edge].x + (shell[(edge + 1) % ring.length].x - shell[edge].x) * t + nx * c, y: shell[edge].y + (shell[(edge + 1) % ring.length].y - shell[edge].y) * t + ny * c };
      };
      const mirror = p => { const c = clear(p); return c ? { ...p, x: p.x - 2 * nx * c, y: p.y - 2 * ny * c } : p; };
      for (let i = 1; i < poly.length - 1; i++) {
        const tri = [poly[0], poly[i], poly[i + 1]];
        const along = p => ((p.x - a.x) * dx + (p.y - a.y) * dy) / len;
        if (Math.abs((along(tri[1]) - along(tri[0])) * (tri[2].z - tri[0].z) - (along(tri[2]) - along(tri[0])) * (tri[1].z - tri[0].z)) < 1e-8) continue;
        faces.push({ ...f, points: tri.map(move), edge });
        faces.push({ ...f, points: [...tri].reverse().map(mirror), interior: true, edge, wallDirection: { x: -dx, y: -dy } });
      }
    }
    const skinWall = base.authored ? base.faces.find(f => f.kind === 'wall' && f.fallbackUV) : null;
    if (outer) ring.forEach((d, i) => {
      const c = ring[(i + 1) % ring.length], a = outer[i], b = outer[(i + 1) % ring.length];
      if (skinWall) {
        const [tu, tv] = skinWall.fallbackUV;
        for (const tri of [[a, b, c], [a, c, d]]) faces.push({
          ...skinWall, points: tri.map(p => ({ x: p.x, y: p.y, z: H, tu, tv })),
          projected: tri.map(() => ({})), kind: 'trim', layer: 1, wallTop: true, edge: i, wallDirection: undefined, feature: 'wall-top'
        });
        return;
      }
      const length = Math.hypot(c.x - d.x, c.y - d.y);
      const top = [{ ...a, u: 0, v: 112 }, { ...b, u: Math.min(507, length / DETAIL_SCALE), v: 112 },
        { ...c, u: Math.min(507, length / DETAIL_SCALE), v: 116 }, { ...d, u: 0, v: 116 }];
      for (const tri of [[top[0], top[1], top[2]], [top[0], top[2], top[3]]])
        faces.push({ points: tri.map(p => ({ ...p, z: H })), kind: 'trim', rawUV: true, light: 1, layer: 1, wallTop: true, edge: i });
    });
    const mesh = {
      ...base, faces, height: H, wallOutset: outer ? thickness : 0, roofTriangles: 0,
      wallTriangles: faces.filter(f => f.kind === 'wall').length, trimTriangles: faces.filter(f => f.kind === 'trim').length,
      interior: true, edges: ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length], index: i }))
    };
    return cachePut(meshCache, key, mesh);
  }

  // Crumbling foundation wrecks: chunky broken masonry around open ground.
  function specialGeometry(points, recipe, streets = [], identity = '') {
    const pointKey = p => p.x.toFixed(4) + ',' + p.y.toFixed(4);
    const key = 'wreck:' + points.map(pointKey).join(';') + ':' + identity + ':' + streets.map(line => line.map(pointKey).join(';')).join('|');
    if (meshCache.has(key)) return meshCache.get(key);
    const seed = Array.from(String(identity || points.map(p => p.x + ',' + p.y).join(';'))).reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
    const random = (n, salt) => hash(seed + n, salt);
    const H = 14, SECTION = 11, base = geometry(points, 'ridge', H, 0), faces = [], W = LOOK.wreck;
    const xs2 = points.map(p => p.x), ys = points.map(p => p.y), [xlo, xhi, ylo, yhi] = [Math.min(...xs2), Math.max(...xs2), Math.min(...ys), Math.max(...ys)];
    const ring = base.ring, inward = PolygonGeometry.polyArea(ring) < 0 ? -1 : 1;
    const depth = (o, n, skip) => ring.reduce((best, c, j) => {
      if (j === skip) return best;
      const d = ring[(j + 1) % ring.length], ex = d.x - c.x, ey = d.y - c.y, den = n.x * ey - n.y * ex;
      if (Math.abs(den) < 1e-9) return best;
      const t = ((c.x - o.x) * ey - (c.y - o.y) * ex) / den, s = ((c.x - o.x) * n.y - (c.y - o.y) * n.x) / den;
      return t > 1e-6 && s >= 0 && s <= 1 ? Math.min(best, t) : best;
    }, Infinity);
    const clipFootprint = PolygonGeometry.createFootprintClipper(ring);
    let piece = null; const pieces = [];
    const tri = (pts, kind, extra) => { faces.push({ points: pts, kind, light: 1, layer: 0, piece, ...extra }); return faces.at(-1); };
    const quad = (a, b, c, d, kind, extra) => { tri([a, b, c], kind, extra); tri([a, c, d], kind, extra); };
    const clippedRing = core => core.flatMap((q, i) => [core[(i + core.length - 1) % core.length], core[(i + 1) % core.length]].map(r => {
      const length = Math.hypot(r.x - q.x, r.y - q.y) || 1, chip = Math.min(1, length * .2);
      return { x: q.x + (r.x - q.x) * chip / length, y: q.y + (r.y - q.y) * chip / length };
    }));
    const streetEntrance = streetDoor(ring, streets);
    let gap = null, doorway = null;
    if (ring.length >= 3) {
      let parts = [];
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length], len = Math.hypot(b.x - a.x, b.y - a.y);
        const count = Math.max(1, Math.floor(len / SECTION)), dir = { x: b.x - a.x, y: b.y - a.y };
        const normal = { x: -dir.y / len * inward, y: dir.x / len * inward };
        let free = Infinity;
        for (let k = 0; k < count; k++) free = Math.min(free, depth({ x: a.x + dir.x * (k + .5) / count, y: a.y + dir.y * (k + .5) / count }, normal, i));
        const width = Math.max(.5, Math.min(8, free * .4));
        const band = (t, side) => ({ x: a.x + dir.x * t + normal.x * width * (side + 1) / 2, y: a.y + dir.y * t + normal.y * width * (side + 1) / 2 });
        for (let k = 0; k < count; k++) {
          const t0 = k / count, t1 = (k + 1) / count;
          parts.push({ edge: i, len, dir, t0, t1, h: len > 75 && Math.abs(k - (count - 1) / 2) < 1.25 ? 0 : ([5, 10, 14, 11, 5, 0, 0, 0, 0][k % 9] * (.94 + .06 * random(i * 97 + k, 19))), o0: band(t0, -1), o1: band(t1, -1), i0: band(t0, 1), i1: band(t1, 1) });
        }
      });
      const longest = parts.reduce((a, b) => b.len > a.len ? b : a).edge, span = parts.filter(p => p.edge === longest);
      const start = Math.max(0, Math.floor(span.length / 2) - 1), gone = span[start], last = span[Math.min(start + 1, span.length - 1)];
      gone.h = 0; last.h = 0; gap = { o0: gone.o0, o1: last.o1, i0: gone.i0, i1: last.i1 };
      if (streetEntrance) {
        const bays = parts.filter(p => p.edge === streetEntrance.edge && p.t0 < .5 + DOOR.width / (2 * p.len) && p.t1 > .5 - DOOR.width / (2 * p.len));
        if (bays.length) {
          for (const p of bays) p.h = 0;
          doorway = { ...streetEntrance, o0: bays[0].o0, o1: bays.at(-1).o1, i0: bays[0].i0, i1: bays.at(-1).i1 };
        }
      }
      const standing = parts.filter(p => p.h > 0);
      if (standing.length) standing.reduce((a, b) => a.h > b.h ? a : b).h = H;
      parts.forEach(p => {
        const { dir, len, t0, t1, h } = p; if (h < .5) return;
        const joint = Math.min(.25, len * (t1 - t0) / 8), dx = dir.x / len, dy = dir.y / len;
        const shift = (q, k) => ({ x: q.x + dx * k, y: q.y + dy * k });
        const core = [shift(p.o0, joint), shift(p.o1, -joint), shift(p.i1, -joint), shift(p.i0, joint)];
        for (const contained of clipFootprint(core)) {
          const rim = clippedRing(contained);
          piece = pieces.length; pieces.push({ a: p.o0, b: p.o1 });
          rim.forEach((q, i) => {
            const r = rim[(i + 1) % rim.length], span = Math.hypot(r.x - q.x, r.y - q.y), u = 8 + (len * t0) % 192;
            const uv = (pt, z, offset) => ({ ...pt, z, u: u + offset, v: 8 + H - z });
            quad(uv(q, 0, 0), uv(r, 0, span), uv(r, h, span), uv(q, h, 0), 'wall', {
              rawUV: true, wreckMasonry: true, wallDirection: { x: r.x - q.x, y: r.y - q.y },
              interior: i === 5, light: i === 5 ? WRECK_INSIDE_LIGHT : 1, wallEnd: i === 3 || i === 7, wallBevel: i % 2 === 0
            });
          });
          const cap = rim.map(q => ({ ...q, z: h, u: 272 + q.x - p.o0.x, v: 24 + q.y - p.o0.y }));
          for (let i = 1; i < cap.length - 1; i++) tri([cap[0], cap[i], cap[i + 1]], 'trim', { color: 0xffffff, layer: 2.4, wallTop: true, rawUV: true, chippedCap: true });
        }
      });
    } else for (const f of base.faces.filter(f => f.kind === 'wall')) { faces.push(f); faces.push({ ...f, interior: true, light: WRECK_INSIDE_LIGHT, points: [...f.points].reverse() }); }
    const inside = p => {
      let hit = false;
      points.forEach((a, i) => { const b = points[(i + 1) % points.length]; if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)) hit = !hit; });
      return hit;
    };
    for (const t of triangulate(points).triangles) faces.push({ kind: 'roof', debris: true, layer: -1, color: 0xffffff, light: 1, rawUV: true, points: (cross(...t) < 0 ? [...t].reverse() : t).map(p => ({ ...p, z: 0, u: 1 + (p.x - xlo) / Math.max(1, xhi - xlo) * 382, v: 129 + (p.y - ylo) / Math.max(1, yhi - ylo) * 382 })) });
    const border = poly => {
      if (cross(poly[0], poly[1], poly[2]) < 0) poly = [...poly].reverse();
      for (let i = 1; i < poly.length - 1; i++) faces.push({ kind: 'trim', debris: true, footprintBorder: true, layer: -.8, color: WRECK_BORDER.color, opacity: WRECK_BORDER.alpha, light: 1, rawUV: true, points: [poly[0], poly[i], poly[i + 1]].map(p => ({ ...p, z: .01 })) });
    };
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len, nx = -dy * WRECK_BORDER.width, ny = dx * WRECK_BORDER.width;
      const phase = Math.floor(random(i, 83) * WRECK_BORDER.period);
      for (let at = 1; at < len - 1;) {
        const start = (phase + at) % WRECK_BORDER.period, end = Math.min(len - 1, at + WRECK_BORDER.period - start);
        const p = { x: a.x + dx * at, y: a.y + dy * at }, q = { x: a.x + dx * end, y: a.y + dy * end };
        const u0 = WRECK_BORDER.maskX + start, u1 = u0 + end - at, v0 = WRECK_BORDER.maskY + 1, v1 = v0 + 6;
        for (const part of clipFootprint([{ x: p.x + nx, y: p.y + ny }, { x: q.x + nx, y: q.y + ny }, q, p]))
          border(part.map(r => ({ ...r, u: u0 + (r.x - p.x) * dx + (r.y - p.y) * dy, v: v1 - ((r.x - p.x) * -dy + (r.y - p.y) * dx) / WRECK_BORDER.width * (v1 - v0) })));
        at = end;
      }
    });
    const chunk = (k, x, y) => {
      const n = hash(seed + k, 29), m = hash(seed + k, 31), a = n * Math.PI, dx = Math.cos(a), dy = Math.sin(a);
      const L = (4 + 4 * m) / 2, w = (4 + 1 * n) / 2, h = 2 + 2 * hash(seed + k, 37);
      const base = [{ x: x - dx * L + dy * w, y: y - dy * L - dx * w }, { x: x + dx * L + dy * w, y: y + dy * L - dx * w }, { x: x + dx * L - dy * w, y: y + dy * L + dx * w }, { x: x - dx * L - dy * w, y: y - dy * L + dx * w }];
      if (!clipFootprint.contains(base)) return false;
      piece = pieces.length; pieces.push({ a: { x: x - 2, y }, b: { x: x + 2, y } });
      const ccw = cross(base[0], base[1], base[2]) > 0, rim = clippedRing(ccw ? base : [...base].reverse());
      rim.forEach((p, i) => {
        const q = rim[(i + 1) % rim.length], e = [{ ...p, z: 0 }, { ...q, z: 0 }, { ...q, z: h }, { ...p, z: h }].map((v, j) => ({ ...v, u: 8 + (j === 1 || j === 2 ? Math.hypot(q.x - p.x, q.y - p.y) : 0), v: 16 - v.z }));
        quad(e[0], e[1], e[2], e[3], 'trim', { color: W.top, layer: -.4, rubble: true, rubbleHeight: h, wreckMasonry: true, rawUV: true, wallDirection: { x: q.x - p.x, y: q.y - p.y } });
      });
      const lid = rim.map(p => ({ ...p, z: h, u: 272 + p.x - x, v: 16 + p.y - y }));
      for (let i = 1; i < lid.length - 1; i++) tri([lid[0], lid[i], lid[i + 1]], 'trim', { layer: -.3, rubble: true, rubbleTop: true, wallTop: true, chippedCap: true, rawUV: true, color: 0xffffff });
      return true;
    };
    let chunks = 0;
    if (gap) {
      const mx = (gap.o0.x + gap.o1.x) / 2, my = (gap.o0.y + gap.o1.y) / 2, ox = mx - (gap.i0.x + gap.i1.x) / 2, oy = my - (gap.i0.y + gap.i1.y) / 2, ol = Math.hypot(ox, oy) || 1;
      const tx = gap.o1.x - gap.o0.x, ty = gap.o1.y - gap.o0.y;
      for (const [along, out] of [[-.3, 4], [.25, 6]]) { if (chunk(chunks, mx + tx * along - ox / ol * out, my + ty * along - oy / ol * out)) chunks++; }
    }
    const rubbleCount = Math.max(10, Math.min(24, Math.round(Math.abs(PolygonGeometry.polyArea(points)) / 900)));
    for (let k = 0; k < rubbleCount * 8 && chunks < rubbleCount; k++) {
      const n = hash(seed + k, 41), m = hash(seed + k, 43);
      const x = xlo + 6 + (xhi - xlo - 12) * n, y = ylo + 6 + (yhi - ylo - 12) * m;
      if (inside({ x, y }) && chunk(chunks, x, y)) chunks++;
    }
    const mesh = { ...base, faces, pieces, gap, doorway, roofTriangles: faces.filter(f => f.kind === 'roof').length, wallTriangles: faces.filter(f => f.kind === 'wall').length, trimTriangles: faces.filter(f => f.kind === 'trim').length, damaged: true };
    return cachePut(meshCache, key, mesh);
  }

  // No-op stub until scene_create.js drops the call in Batch 3.
  function prepareRogueWreck() {}

  function wreckInteriorSheet(scene) {
    if (scene.textures.exists('wreck_plinth')) return scene.textures.get('wreck_plinth');
    const key = 'lowpoly:wreck-plinth-fallback';
    if (scene.textures.exists(key)) return scene.textures.get(key);
    const tex = scene.textures.createCanvas(key, 512, 512), ctx = tex.getContext();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#968a76'; ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = '#b6aa93'; ctx.fillRect(256, 0, 256, 128);
    ctx.fillStyle = 'rgba(76,70,59,0.72)'; ctx.fillRect(0, 128, 512, 384);
    ctx.clearRect(399, 136, 66, 8); ctx.fillStyle = '#ffffff';
    for (const [x, w] of [[0, 7], [13, 5], [26, 8], [39, 6], [52, 4], [64, 1]]) ctx.fillRect(400 + x, 136, w, 8);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(508, 124, 4, 4);
    tex.refresh(); tex.setFilter(Phaser.Textures.FilterMode.NEAREST); return tex;
  }

  // Lightweight fallback sheet for retail interiors and unskinned calls.
  function material(scene, recipe) {
    if (recipe.shape === 'wreck') return wreckInteriorSheet(scene);
    const key = 'fallback:lowpoly:' + recipe.body.toString(16) + ':' + recipe.roof.toString(16);
    if (scene.textures.exists(key)) return scene.textures.get(key);
    if (!scene.textures.createCanvas) return { key, roofTone: recipe.roof };
    const tex = scene.textures.createCanvas(key, 512, 512), ctx = tex.getContext();
    const css = c => '#' + c.toString(16).padStart(6, '0');
    ctx.fillStyle = css(recipe.body); ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = css(recipe.roof); ctx.fillRect(0, 128, 512, 384);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(508, 124, 4, 4);
    tex.roofTone = recipe.roof;
    tex.refresh(); tex.setFilter(Phaser.Textures.FilterMode.NEAREST); return tex;
  }

  function interiorSheet(scene, exterior) {
    if (!scene.textures.createCanvas) return exterior;
    const key = 'interior-v2:' + exterior.key;
    if (scene.textures.exists(key)) return scene.textures.get(key);
    const tex = scene.textures.createCanvas(key, 512, 512), ctx = tex.getContext();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(exterior.getSourceImage(), 0, 0, 512, 512);
    if (scene.textures.exists('interior_walls')) {
      const wall = scene.textures.get('interior_walls').getSourceImage();
      for (let y = 9; y < 105; y += 24) for (let x = 0; x < 512; x += 30) ctx.drawImage(wall, 113, 576, 30, 32, x, y, 30, 24);
      for (let x = 0; x < 512; x += 30) for (let y = 9; y < 105; y += 24) ctx.drawImage(wall, 113, 560, 30, 16, x, y, 30, 3);
      for (let x = 0; x < 512; x += 30) ctx.drawImage(wall, 113, 560, 30, 16, x, 110, 30, 8);
    } else {
      ctx.fillStyle = '#954a39'; ctx.fillRect(0, 110, 508, 10);
      ctx.fillStyle = '#b45c3a'; ctx.fillRect(0, 112, 508, 1);
      ctx.fillStyle = '#4a2123'; ctx.fillRect(0, 116, 508, 2);
      for (let x = 3; x < 508; x += 13) { ctx.fillStyle = '#7e210d'; ctx.fillRect(x, 114, 8, 1); }
    }
    tex.refresh(); tex.setFilter(Phaser.Textures.FilterMode.NEAREST); return tex;
  }

  function active(scene) { return scene.game?.renderer?.type === 2; }
  function roguePipeline(scene, renderer) {
    const key = 'RogueBuildingMaterial';
    if (!renderer.pipelines.has(key)) {
      const fragment = renderer.pipelines.get('MultiPipeline').shaders[0].program.fragmentSource.replace('vec4 color = texture * texel;', `
        if(texture.a>0.0){
          vec3 paint=texture.rgb/texture.a;
          float value=dot(paint,vec3(0.299,0.587,0.114));
          paint=mix(vec3(value),paint,0.62);
          paint=(paint-0.5)*0.88+0.5;
          texture.rgb=mix(paint,vec3(0.49,0.50,0.38),0.14)*texture.a;
        }
        vec4 color = texture * texel;`);
      renderer.pipelines.add(key, new Phaser.Renderer.WebGL.Pipelines.MultiPipeline({ game: scene.game, fragShader: fragment }));
    }
    return renderer.pipelines.get(key);
  }

  const CULL_PAD_PX = 4;
  function offCamera(src, camera, matrix) {
    const b = src._cull;
    if (!b || !(camera.width > 0) || !(camera.height > 0)) return false;
    let l = Infinity, t = Infinity, r = -Infinity, d = -Infinity;
    for (let i = 0; i < 4; i++) {
      const px = i & 1 ? b.right : b.left, py = i & 2 ? b.bottom : b.top, x = matrix.getX(px, py), y = matrix.getY(px, py);
      if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > d) d = y;
    }
    const pad = CULL_PAD_PX * Math.max(1, camera.zoom || 1), cx = camera.x || 0, cy = camera.y || 0;
    return r < cx - pad || d < cy - pad || l > cx + camera.width + pad || t > cy + camera.height + pad;
  }

  function renderObject(scene) {
    const obj = scene.add.graphics();
    (scene.worldContainer || scene.buildingWallContainer).add(obj);
    obj._worldGeometry = true;
    obj._huAnchor = { x: 0, y: 0 };
    obj.renderWebGL = function (renderer, src, camera, parentMatrix) {
      camera.addToRenderList(src);
      const matrix = Phaser.GameObjects.GetCalcMatrix(src, camera, parentMatrix).calc;
      if (offCamera(src, camera, matrix)) return;
      if (src._lowpolyFaces[0]?.sourceArt && typeof AuthoredBuildingRenderer !== 'undefined') {
        AuthoredBuildingRenderer.draw(scene, renderer, src, camera, matrix); return;
      }
      const pipeline = renderer.pipelines.set(src._roguePalette ? roguePipeline(scene, renderer) : renderer.pipelines.get('MultiPipeline'), src);
      renderer.pipelines.preBatch(src);
      const tu = 510 / 512, tv = 126 / 512, px = camera.zoom * LOOK.inkPx;
      const toTint = Phaser.Renderer.WebGL.Utils.getTintAppendFloatAlpha, faces = src._lowpolyFaces;
      const baseAlpha = camera.alpha * src.alpha, wreck = src._wreck;
      if (LOOK.inkPx > 0 && src.alpha === 1 && !src._noInk) {
        const tint = toTint(wreck ? LOOK.wreck.ink : LOOK.ink, baseAlpha);
        for (const f of faces) {
          if (!f.visible) continue;
          if (pipeline.shouldFlush(3)) pipeline.flush();
          const unit = pipeline.setTexture2D(f.texture.source[0].glTexture);
          for (let i = 0; i < 3; i++) { const p = f.projected[i]; pipeline.batchVert(matrix.getX(p.x, p.y), matrix.getY(p.x, p.y) - px, tu, tv, unit, 0, tint); }
        }
      }
      for (const f of faces) {
        if (!f.visible) continue;
        if (pipeline.shouldFlush(3)) pipeline.flush();
        const unit = pipeline.setTexture2D(f.texture.source[0].glTexture);
        const alpha = baseAlpha * (f.opacity ?? 1);
        let tints = f._tints;
        if (!tints || f._tintAlpha !== alpha || f._tintLight !== f.light || f._tintTextured !== LOOK.textured) {
          let shade = f.sourceArt ? 255 : wreck ? (f.light < .65 ? 196 : f.light < .88 ? 225 : 255) : f.light < .65 ? 140 : f.light < .88 ? 199 : 255;
          if (f.eaveShadow) shade = Math.round(shade * LOOK.eaveShade);
          const color = LOOK.textured ? (f.color ?? 0xffffff) : f.flat ?? f.color ?? 0xffffff;
          const lit = k => (Math.round((color >> 16) * k) << 16) | (Math.round(((color >> 8) & 255) * k) << 8) | Math.round((color & 255) * k);
          const tint = toTint(lit(shade / 255), alpha);
          const baseShade = wreck ? .52 : .72;
          tints = f._tints || (f._tints = [0, 0, 0]);
          for (let i = 0; i < 3; i++) {
            const contact = f.rubbleHeight ? .65 + .35 * Math.min(1, f.points[i].z / f.rubbleHeight)
              : f.kind === 'wall' && !f.preserveWalls ? baseShade + (1 - baseShade) * Math.min(1, f.points[i].z / Math.max(1, f.eaveHeight)) : 1;
            tints[i] = contact === 1 ? tint : toTint(lit(shade * contact / 255), alpha);
          }
          f._tintAlpha = alpha; f._tintLight = f.light; f._tintTextured = LOOK.textured;
        }
        const textured = LOOK.textured || f.solid || f.kind === 'trim';
        for (let i = 0; i < 3; i++) {
          const p = f.projected[i];
          pipeline.batchVert(matrix.getX(p.x, p.y), matrix.getY(p.x, p.y), textured ? p.u : tu, textured ? p.v : tv, unit, 0, tints[i]);
        }
      }
      renderer.pipelines.postBatch(src);
    };
    return obj;
  }

  function begin(scene) {
    if (!scene._lowpoly) {
      const state = scene._lowpoly = { pool: [], buildings: [], faces: [], builds: 0, angle: NaN, offsetX: 0, offsetY: 0 };
      scene.events?.once('shutdown', () => { for (const key of state.textures || []) scene.textures.remove(key); scene._lowpoly = null; });
    }
    const state = scene._lowpoly;
    for (const obj of state.pool) { obj.visible = false; obj._lowpolyFaces = []; obj._cull = null; }
    state.kept = state.keeping || null; state.keeping = new Map();
    state.buildings = []; state.faces = []; state.keys = new Set(); state.angle = NaN; state.builds++;
    state.enabled = true; return state;
  }

  function eaveSplit(mesh) {
    const levels = [...new Set(mesh.faces.filter(f => f.kind === 'roof' && !f.debris).flatMap(f => f.points.map(p => +p.z.toFixed(2))))];
    const cutZ = (poly, bound, side) => {
      const out = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length], da = (a.z - bound) * side, db = (b.z - bound) * side;
        if (da >= -1e-8) out.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db), p = {};
          for (const k of ['x', 'y', 'z', 'u', 'v']) p[k] = a[k] + (b[k] - a[k]) * t;
          out.push(p);
        }
      });
      return out;
    };
    return mesh.faces.flatMap(f => {
      if (f.kind !== 'wall' || f.interior || f.chimney || f.wreckMasonry) return [f];
      const zs = f.points.map(p => p.z), top = Math.max(...zs), bottom = Math.min(...zs), L = levels.find(l => Math.abs(l - top) < .6);
      if (L == null || bottom > L - LOOK.eaveBand) return [f];
      const upper = cutZ(f.points, L - LOOK.eaveBand, 1), lower = cutZ(f.points, L - LOOK.eaveBand, -1), out = [];
      for (const [poly, shadow] of [[lower, false], [upper, true]]) for (let i = 1; i < poly.length - 1; i++) out.push({ ...f, points: [poly[0], poly[i], poly[i + 1]], eaveShadow: shadow || undefined });
      return out;
    });
  }

  function atlasFaces(mesh, roofPeriod = 288) {
    const result = [], vOffset = mesh.uvBaseline ? 0 : 77 - mesh.height;
    const cut = (poly, axis, bound, side) => {
      const out = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length], da = (a[axis] - bound) * side, db = (b[axis] - bound) * side;
        if (da >= -1e-8) out.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db), p = {};
          for (const k of ['x', 'y', 'z', 'u', 'v', 'tu', 'tv']) p[k] = a[k] + (b[k] - a[k]) * t;
          out.push(p);
        }
      });
      return out;
    };
    const wrap = (polys, axis, limit, period) => polys.flatMap(poly => {
      const lo = Math.min(...poly.map(p => p[axis])), hi = Math.max(...poly.map(p => p[axis]));
      if (lo >= 0 && hi <= limit) return [poly];
      const pieces = [];
      for (let tile = Math.floor(lo / period); tile <= Math.floor((hi - 1e-8) / period); tile++) {
        const clipped = cut(cut(poly, axis, tile * period, 1), axis, (tile + 1) * period, -1);
        if (clipped.length >= 3) pieces.push(clipped.map(p => ({ ...p, [axis]: p[axis] - tile * period })));
      }
      return pieces;
    });
    for (const face of eaveSplit(mesh)) {
      const roof = face.kind === 'roof', trim = (face.kind === 'trim' && !face.rawUV) || !!face.solid, raw = !!face.rawUV;
      const points = face.points.map(p => ({
        ...p, tu: trim ? 510 : raw ? p.u : roof ? p.u / DETAIL_SCALE : p.u,
        tv: trim ? 126 : raw ? p.v : roof ? p.v / DETAIL_SCALE : 105 - (105 - p.v - vOffset) / DETAIL_SCALE
      }));
      let polys = [points];
      if (face.kind === 'wall' && face.wallSpan && !raw && !trim) polys = cornerBays(polys, face.wallSpan, cut);
      if (!trim && !raw) {
        polys = wrap(polys, 'tu', roof ? 511 : 507, roof ? roofPeriod : 468);
        polys = wrap(polys, 'tv', roof ? 383 : 123, roof ? roofPeriod : 72);
      }
      const direction = face.kind === 'wall' ? (face.wallDirection || { x: face.points[1].x - face.points[0].x, y: face.points[1].y - face.points[0].y }) : face.wallDirection;
      for (const poly of polys) for (let i = 1; i < poly.length - 1; i++) {
        const tri = [poly[0], poly[i], poly[i + 1]];
        if (!trim && Math.abs((tri[1].tu - tri[0].tu) * (tri[2].tv - tri[0].tv) - (tri[1].tv - tri[0].tv) * (tri[2].tu - tri[0].tu)) < 1e-9) continue;
        result.push({ ...face, wallDirection: direction, points: tri.map(p => ({ ...p, tu: p.tu / 512, tv: (p.tv + (roof && !trim && !raw ? 128 : 0)) / 512 })) });
      }
    }
    return result;
  }

  const preparedMeshParts = new WeakMap();
  function preparedParts(mesh, roofPeriod = 288) {
    let periods = preparedMeshParts.get(mesh);
    if (!periods) preparedMeshParts.set(mesh, periods = new Map());
    if (periods.has(roofPeriod)) return periods.get(roofPeriod);
    const parts = mesh.pieces ? [
      ...mesh.pieces.map((edge, i) => ({ ...mesh, faces: mesh.faces.filter(f => f.piece === i), edge, noInk: true })).filter(p => p.faces.length),
      { ...mesh, faces: mesh.faces.filter(f => f.debris), ground: true, noInk: true },
    ] : mesh.edges ? mesh.edges.map(edge => ({
      ...mesh, faces: mesh.faces.filter(f => f.edge === edge.index), edge, noInk: true
    })).filter(p => p.faces.length) : [mesh];
    const prepared = parts.map(part => ({ part, faces: part.authored ? part.faces : atlasFaces(part, roofPeriod) }));
    periods.set(roofPeriod, prepared);
    return prepared;
  }

  const DOOR = { width: 10, height: 13, margin: 4, reach: 192 };
  function streetDoor(points, streets) {
    const ring = triangulate(points).ring;
    let best = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < DOOR.width + 2 * DOOR.margin) continue;
      const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }, normal = { x: along.y, y: -along.x };
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      for (const [c, d] of streets) {
        const dx = d.x - c.x, dy = d.y - c.y, len2 = dx * dx + dy * dy;
        if (!len2) continue;
        const t = Math.max(0, Math.min(1, ((center.x - c.x) * dx + (center.y - c.y) * dy) / len2));
        const vx = c.x + dx * t - center.x, vy = c.y + dy * t - center.y, distance = Math.hypot(vx, vy);
        if (distance > DOOR.reach || vx * normal.x + vy * normal.y < distance * .5) continue;
        if (!best || distance < best.distance) best = { center, along, normal, distance, edge: i };
      }
    }
    return best;
  }
  function edgeDoor(points, edge) {
    const ring = triangulate(points).ring;
    if (edge == null || edge < 0 || edge >= ring.length) return null;
    const a = ring[edge], b = ring[(edge + 1) % ring.length], length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < DOOR.width + 2 * DOOR.margin) return null;
    const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }, normal = { x: along.y, y: -along.x };
    return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, along, normal, distance: 0, edge };
  }
  function ringEdgeNearest(points, at) {
    const ring = triangulate(points).ring;
    let best = -1, bestD = Infinity;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / l2)), d = Math.hypot(at.x - (a.x + dx * t), at.y - (a.y + dy * t));
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }
  function doorFaces(door) {
    if (!door) return [];
    const faces = [], { center, along, normal } = door;
    const panel = (x0, x1, z0, z1, color, layer) => {
      const point = (x, z) => ({ x: center.x + along.x * x + normal.x * .1, y: center.y + along.y * x + normal.y * .1, z, u: 0, v: 0 });
      const a = point(x0, z0), b = point(x1, z0), c = point(x1, z1), d = point(x0, z1);
      for (const points of [[a, b, c], [a, c, d]]) faces.push({ points, kind: 'trim', color, layer, light: 1, door: true, wallDirection: along });
    };
    panel(-5, 5, 0, 13, 0x30262a, .10);
    panel(-3.8, 3.8, .7, 11.8, 0x79503b, .11);
    for (const x of [-1.3, 1.3]) panel(x - .2, x + .2, .7, 11.8, 0x4d342c, .12);
    panel(-3.8, 3.8, 2, 2.7, 0xa37b53, .13);
    panel(2.3, 3.1, 5.3, 6.2, 0xd4b775, .14);
    return faces;
  }

  // A reviewed model's skin (AuthoredBuildings.skin) on the lot's own walls.
  // Supports multi-storey stacking (e.g. 2-storey Home double-stacking pp_cabin).
  const outlineCache = new WeakMap();
  function authoredOutline(skin, ring, entrance = null, facadeRows = null, stories = 1) {
    let entries = outlineCache.get(skin);
    if (!entries) outlineCache.set(skin, entries = []);
    const floors = Math.max(1, Math.round(stories || 1));
    const key = [entrance, facadeRows, floors, ring.map(p => p.x.toFixed(4) + ',' + p.y.toFixed(4)).join(';')].join('|');
    const retained = entries.find(entry => entry.key === key);
    if (retained) return retained.mesh;
    const rows = facadeRows ?? skin.facade.rows;
    const F = { ...skin.facade, v: skin.facade.v + skin.facade.rows - rows, rows };
    const d = skin.texel, storeyH = F.rows * d, H = storeyH * floors, R = skin.roof, ppFlat = !!skin.spec.ppFlat;
    const g = geometry(ring, skin.flat ? 'flat' : 'ridge', H, skin.flat ? 0 : ROOF_OVERHANG, skin.chimneys, entrance, skin.roofRise), faces = [];
    const emit = (points, uv, kind, extra = {}) => {
      if (points.length < 3) return;
      for (let i = 1; i < points.length - 1; i++) {
        const ids = [0, i, i + 1], ps = ids.map(j => ({ x: points[j].x, y: points[j].y, z: points[j].z, tu: uv[j][0] / 512, tv: uv[j][1] / 1024 }));
        faces.push({
          ...skin.template, points: ps, projected: ps.map(() => ({})), kind, layer: 0, color: 0xffffff, light: 1, shade: 1,
          sourceArt: true, rawUV: true, preserveWalls: true, feature: 'body',
          fallbackUV: [skin.wall[0] / 512, skin.wall[1] / 1024], wallDirection: undefined, ...extra
        });
      }
    };
    const constant = (points, [u, v], kind, extra) => emit(points, points.map(() => [u, v]), kind, extra);
    const clipZ = (poly, z, side) => {
      const out = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length], da = (a.z - z) * side, db = (b.z - z) * side;
        if (da >= -1e-8) out.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db);
          out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t });
        }
      });
      return out;
    };
    const tile = (poly, key, period) => {
      const lo = Math.min(...poly.map(p => p[key])), hi = Math.max(...poly.map(p => p[key])), out = [];
      for (let n = Math.floor(lo / period); n * period < hi - 1e-7; n++) {
        let piece = poly;
        for (const [bound, side] of [[n * period, 1], [(n + 1) * period, -1]]) {
          const next = [];
          piece.forEach((a, i) => {
            const b = piece[(i + 1) % piece.length], da = (a[key] - bound) * side, db = (b[key] - bound) * side;
            if (da >= -1e-8) next.push(a);
            if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
              const t = da / (da - db), q = {};
              for (const k of ['x', 'y', 'z', 'u', 'v']) q[k] = a[k] + (b[k] - a[k]) * t;
              next.push(q);
            }
          });
          piece = next;
        }
        if (piece.length >= 3) out.push(piece.map(p => ({ ...p, [key]: p[key] - n * period })));
      }
      return out;
    };
    // Walls: complete facade bays stacked per storey up to the eaves.
    g.ring.forEach((a, i) => {
      const b = g.ring[(i + 1) % g.ring.length], L = Math.hypot(b.x - a.x, b.y - a.y); if (L < 1e-6) return;
      const at = (t, z) => ({ x: a.x + (b.x - a.x) * t / L, y: a.y + (b.y - a.y) * t / L, z }), dir = { wallDirection: { x: b.x - a.x, y: b.y - a.y } }, len = L / d;
      const parts = F.period ? Array.from({ length: Math.ceil(len / F.period - 1e-6) }, (_, k) => { const l = k * F.period, r = Math.min(len, l + F.period); return [l, r, F.period, F.period - (r - l)]; })
        : sourceFacadeSlices(skin.spec, len).parts;
      for (let floor = 0; floor < floors; floor++) {
        const z0 = floor * storeyH, z1 = z0 + storeyH;
        for (const [l, r, u0, u1] of parts) emit([at(l * d, z0), at(r * d, z0), at(r * d, z1), at(l * d, z1)], [[u0, F.v + F.rows], [u1, F.v + F.rows], [u1, F.v], [u0, F.v]], 'wall', dir);
      }
      if (i === g.entranceEdge) {
        const D = skin.door, W = skin.spec.right - skin.spec.left;
        const center = F.period ? len / 2 : sourceFacadeSlices(skin.spec, len).center;
        const from = Math.max(0, Math.min(len - D.w, F.period ? center - D.w / 2 : center + W / 2 - (D.u - skin.spec.left) - D.w));
        if (len >= D.w + 2) {
          const nx = (b.y - a.y) / L * .1, ny = -(b.x - a.x) / L * .1, lift = p => ({ ...p, x: p.x + 2 * nx, y: p.y + 2 * ny }), z0 = D.bottom * d, z1 = z0 + D.h * d;
          emit([at(from * d, z0), at((from + D.w) * d, z0), at((from + D.w) * d, z1), at(from * d, z1)].map(lift), [[D.u + D.w, D.v + D.h], [D.u, D.v + D.h], [D.u, D.v], [D.u + D.w, D.v]], 'wall', { ...dir, layer: .1 });
        }
      }
    });
    if (ppFlat) {
      const deckZ = H + (skin.spec.slabHeight || 0) * d;
      let outer = g.ring;
      for (let lip = 3 * d; lip >= .01; lip /= 2) {
        const expanded = PolygonGeometry.offsetRing(g.ring, -lip);
        if (expanded) { outer = expanded; break; }
      }
      for (const tri of triangulate(g.ring).triangles) {
        const pts = tri.map(p => ({ ...p, z: deckZ, u: p.x / d, v: p.y / d }));
        for (const across of tile(pts, 'u', R.w)) for (const piece of tile(across, 'v', R.h))
          emit(piece, piece.map(p => [R.u + Math.max(.5, Math.min(R.w - .5, p.u)), R.v + Math.max(.5, Math.min(R.h - .5, p.v))]), 'roof', { roofPalette: true, layer: 2, feature: 'flat-deck' });
      }
      outer.forEach((a, i) => {
        const j = (i + 1) % outer.length, b = outer[j], c = g.ring[j], e = g.ring[i], L = Math.hypot(b.x - a.x, b.y - a.y);
        const at = (t, z) => ({ x: a.x + (b.x - a.x) * t / L, y: a.y + (b.y - a.y) * t / L, z });
        for (let t = 0; t < L; t += 16 * d) {
          const end = Math.min(L, t + 16 * d);
          emit([at(t, H), at(end, H), at(end, deckZ), at(t, deckZ)], [[8, 16 + skin.spec.eave], [8 + (end - t) / d, 16 + skin.spec.eave], [8 + (end - t) / d, 16 + skin.spec.eave - skin.spec.slabHeight], [8, 16 + skin.spec.eave - skin.spec.slabHeight]], 'roof', { roofPalette: true, feature: 'flat-fascia' });
        }
        if (outer !== g.ring) {
          constant([a, b, c, e].map(p => ({ ...p, z: deckZ })), [500.5, 616.5], 'roof', { roofPalette: true, feature: 'flat-coping' });
          constant([e, c, b, a].map(p => ({ ...p, z: H })), [508.5, 616.5], 'roof', { roofPalette: true, feature: 'flat-soffit' });
        }
      });
    }
    for (const f of ppFlat ? [] : g.faces) {
      if (f.chimney) {
        if (!skin.chimneys) continue;
        const extra = { chimney: true, feature: 'smithy-chimney', wallDirection: f.wallDirection, layer: f.layer };
        if (f.kind === 'wall') {
          const G = skin.gable || { u: skin.wall[0] - 4, v: skin.wall[1] - 4, w: 8, h: 8 };
          emit(f.points, f.points.map(p => [G.u + .5 + (p.u % G.w), G.v + .5 + (p.v % G.h)]), 'wall', extra);
        } else constant(f.points, skin.wall, 'trim', { ...extra, color: f.color });
        continue;
      }
      if (f.kind === 'wall') {
        const upper = clipZ(f.points, H, 1), G = skin.gable;
        if (upper.length >= 3 && G) {
          const dir = f.wallDirection, L = Math.hypot(dir.x, dir.y);
          const pts = upper.map(p => ({ ...p, u: (p.x * dir.x + p.y * dir.y) / L / d, v: (H - p.z) / d }));
          for (const across of tile(pts, 'u', G.w)) for (const piece of tile(across, 'v', G.h))
            emit(piece, piece.map(p => [G.u + Math.max(.5, Math.min(G.w - .5, p.u)), G.v + Math.max(.5, Math.min(G.h - .5, p.v))]), 'wall', { wallDirection: dir, feature: 'gable' });
        } else if (upper.length >= 3) constant(upper, skin.wall, 'wall', { wallDirection: f.wallDirection });
        if (upper.length >= 3) {
          const W = skin.gableWindow;
          if (W) {
            const edge = g.ring.findIndex((a, i) => { const b = g.ring[(i + 1) % g.ring.length]; return upper.every(p => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) < 1e-4); });
            if (edge >= 0) {
              const a = g.ring[edge], b = g.ring[(edge + 1) % g.ring.length], L = Math.hypot(b.x - a.x, b.y - a.y), lo = (L - W.w * d) / 2, z0 = H + W.bottom * d, z1 = z0 + W.h * d;
              if (lo > 2 * d && Math.max(...upper.map(p => p.z)) >= z1) {
                let panel = clipZ(clipZ(upper, z0, 1), z1, -1).map(p => ({ ...p, u: ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L }));
                for (const [bound, side] of [[lo, 1], [lo + W.w * d, -1]]) {
                  const next = [];
                  panel.forEach((p, i) => {
                    const q = panel[(i + 1) % panel.length], dp = (p.u - bound) * side, dq = (q.u - bound) * side;
                    if (dp >= -1e-8) next.push(p);
                    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) { const t = dp / (dp - dq); next.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t, u: bound }); }
                  });
                  panel = next;
                }
                emit(panel.map(p => ({ ...p, x: p.x + (b.y - a.y) / L * .03, y: p.y - (b.x - a.x) / L * .03 })), panel.map(p => [W.u + (p.u - lo) / d, W.v + W.h - (p.z - z0) / d]), 'wall', { wallDirection: f.wallDirection, layer: .01 });
              }
            }
          }
        }
        continue;
      }
      if (f.kind === 'roof') {
        const pts = f.points.map(p => ({ ...p, u: (skin.flat ? p.x : p.u) / d, v: (skin.flat ? p.y : p.v) / d }));
        const shade = skin.flat ? 1 : f.light < .65 ? .78 : f.light < .88 ? .9 : 1;
        for (const across of tile(pts, 'u', R.w)) for (const piece of tile(across, 'v', R.h))
          emit(piece, piece.map(p => [R.u + Math.max(.5, Math.min(R.w - .5, p.u)), R.v + Math.max(.5, Math.min(R.h - .5, p.v))]), 'roof', { roofPalette: true, shade, layer: 2, fallbackUV: [(R.u + .5) / 512, (R.v + .5) / 1024] });
        continue;
      }
      const texel = skin.trim || (f.rim ? [500.5, 620.5] : f.rimShade ? [508.5, 620.5] : [R.u + 2.5, R.v + 2.5]);
      constant(f.points, texel, 'roof', { roofPalette: true, shade: f.rimShade ? .8 : f.beam ? (f.light < .8 ? .82 : 1.06) : .72, layer: f.layer || 2 });
    }
    skin.recolor(faces);
    const mesh = { ring: g.ring, faces, chimneyMouths: skin.chimneys ? g.chimneyMouths : [], height: Math.max(...faces.flatMap(f => f.points.map(p => p.z))), eaveHeight: H, noInk: true, authored: true, authoredKey: skin.key, entranceEdge: g.entranceEdge };
    if (entries.length >= 96) entries.shift();
    entries.push({ key, mesh });
    return mesh;
  }

  // Simple centroid placement for landmark shells (wizard towers).
  function placeShell(model, ring) {
    const C = Math.cos(Math.PI / 6), points = model.faces.flatMap(f => f.points);
    const loX = Math.min(...points.map(p => p.x)), hiX = Math.max(...points.map(p => p.x));
    const loY = Math.min(...points.map(p => p.y)) * .5, hiY = Math.max(...points.map(p => p.y)) * .5;
    const W = hiX - loX || 1, D = hiY - loY || 1;
    const xs = ring.map(p => p.x), ys = ring.map(p => p.y);
    let center = (typeof WorldGen !== 'undefined' && WorldGen.ringCentroid)
      ? WorldGen.ringCentroid(ring)
      : { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    if (!PolygonGeometry.pointInPolygon(ring, center, 1e-7)) {
      const tris = triangulate(ring).triangles;
      if (tris.length) {
        const t = tris.reduce((a, b) => Math.abs(cross(...b)) > Math.abs(cross(...a)) ? b : a);
        center = { x: (t[0].x + t[1].x + t[2].x) / 3, y: (t[0].y + t[1].y + t[2].y) / 3 };
      }
    }
    const scale = Math.min((Math.max(...xs) - Math.min(...xs)) / W, (Math.max(...ys) - Math.min(...ys)) / D);
    const move = p => ({ ...p, x: center.x + (p.x - (loX + hiX) / 2) * scale, y: center.y + (p.y * .5 - (loY + hiY) / 2) * scale, z: p.z * C * scale });
    const faces = model.faces.map(f => ({ ...f, sourceArt: true, rawUV: true, preserveWalls: true, points: f.points.map(move) }));
    return { ...model, faces, ring, center, height: Math.max(...faces.flatMap(f => f.points.map(p => p.z))), noInk: true, authored: true };
  }

  function retainSignature(local, recipe, variant, streets, left, top, entrance) {
    const r = v => Math.round(v * 64);
    let sig;
    try { sig = JSON.stringify(recipe); } catch (error) { return null; }
    sig += '|' + variant + '|' + entrance + '|' + (typeof RogueObjects !== 'undefined' && !!RogueObjects.enabled) + '|';
    for (const p of local) sig += r(p.x) + ',' + r(p.y) + ';';
    sig += '|';
    for (const line of streets) { for (const p of line) sig += r(p.x - left) + ',' + r(p.y - top) + ';'; sig += '/'; }
    return sig;
  }

  function add(scene, pts, recipe, variant, key, streets = [], entrance = null) {
    const state = scene._lowpoly, left = Math.min(...pts.map(p => p.x)), top = Math.min(...pts.map(p => p.y));
    const local = pts.map(p => ({ x: p.x - left, y: p.y - top }));
    const right = Math.max(...pts.map(p => p.x)), bottom = Math.max(...pts.map(p => p.y));
    streets = streets.filter(([a, b]) => Math.max(a.x, b.x) >= left - DOOR.reach
      && Math.min(a.x, b.x) <= right + DOOR.reach && Math.max(a.y, b.y) >= top - DOOR.reach
      && Math.min(a.y, b.y) <= bottom + DOOR.reach);
    const sig = key != null ? retainSignature(local, recipe, variant, streets, left, top, entrance) : null;
    const kept = sig != null ? state.kept?.get(key) : null;
    if (kept && kept.sig === sig) { state.kept.delete(key); return reseat(kept); }
    const useAuthored = recipe.authored && typeof AuthoredBuildings !== 'undefined';
    const skin = useAuthored ? AuthoredBuildings.skin(scene, recipe.authored.key, recipe.authored.palette) : null;
    const authored = useAuthored && !skin && !recipe.interior ? AuthoredBuildings.build(scene, recipe.authored.key, recipe.authored.palette) : null;
    const localStreets = streets.map(line => line.map(p => ({ x: p.x - left, y: p.y - top })));
    const skinDoor = skin ? (entrance != null ? edgeDoor(local, entrance) : localStreets.length ? streetDoor(local, localStreets) : null) : null;
    const door = skin || authored || recipe.shape ? null : entrance != null ? edgeDoor(local, entrance) : localStreets.length ? streetDoor(local, localStreets) : null;
    let cached = skin ? authoredOutline(skin, local, skinDoor ? skinDoor.edge : null, recipe.authored.facadeRows, recipe.stories)
      : authored ? placeShell(authored, local)
      : recipe.shape === 'wreck' ? specialGeometry(local, recipe, localStreets, key)
      : geometry(local, variant || 'ridge', recipe.stories * FLOOR_HEIGHT + EAVE_RISE, ROOF_OVERHANG, (recipe.chimneys || recipe.chimneyFlare) ? { count: recipe.chimneys || 1, scale: recipe.chimneyScale || 1, flare: recipe.chimneyFlare || 0 } : null, door ? door.edge : null);
    if (recipe.interior) cached = interiorGeometry(cached, LOOK.wallThickness);
    if (door && !recipe.interior) cached = { ...cached, faces: [...cached.faces, ...doorFaces(door)] };
    const texture = skin ? skin.texture : authored ? (authored.texture || authored.faces[0].texture) : material(scene, recipe);
    const insideTexture = recipe.shape === 'wreck' ? wreckInteriorSheet(scene) : recipe.interior && !skin ? interiorSheet(scene, texture) : texture;
    const borderTexture = recipe.shape === 'wreck' ? wreckInteriorSheet(scene) : null;
    if (!authored && !skin) { (state.textures ||= new Set()).add(texture.key); state.textures.add(insideTexture.key); if (borderTexture) state.textures.add(borderTexture.key); }
    const parts = preparedParts(cached, texture.roofPeriod);
    const placed = [];
    for (const part of parts) placed.push(place(part));
    const first = placed[0] || null; let whole = null;
    if (cached.pieces) {
      const faces = placed.flatMap(p => p.faces);
      whole = { faces, roofTriangles: faces.filter(f => f.kind === 'roof').length, wallTriangles: faces.filter(f => f.kind === 'wall').length, trimTriangles: faces.filter(f => f.kind === 'trim').length };
    }
    if (sig != null) state.keeping?.set(key, { sig, left, top, placed, whole });
    return whole ? { ...first, ...whole } : first;

    function reseat(entry) {
      const dx = left - entry.left, dy = top - entry.top;
      for (const mesh of entry.placed) {
        mesh.x = left; mesh.y = top; mesh.footprint = pts;
        if (mesh.edge) { mesh.edge.a.x += dx; mesh.edge.a.y += dy; mesh.edge.b.x += dx; mesh.edge.b.y += dy; }
        state.buildings.push(mesh); if (mesh.faces.length) state.keys.add(key);
        mesh.support.x += dx; mesh.support.y += dy; mesh.support.order = state.buildings.length;
        const index = state.buildings.length - 1, obj = state.pool[index] || (state.pool[index] = renderObject(scene)), flags = mesh.objFlags;
        mesh.obj = obj; obj._lowpolyFaces = mesh.faces; obj._cull = null;
        obj._noInk = flags.noInk; obj._wreck = flags.wreck; obj._roguePalette = flags.roguePalette;
        for (const face of mesh.faces) { face.x = left; face.y = top; state.faces.push(face); }
      }
      entry.left = left; entry.top = top; state.keeping.set(key, entry);
      const first = entry.placed[0] || null;
      return entry.whole ? { ...first, ...entry.whole } : first;
    }
    function place(prepared) {
      const cached = prepared.part;
      const mesh = { ...cached, faces: prepared.faces.map(face => ({ ...face, points: face.points.map(p => ({ ...p })) })) };
      mesh.roofTriangles = mesh.faces.filter(f => f.kind === 'roof').length;
      mesh.wallTriangles = mesh.faces.filter(f => f.kind === 'wall').length;
      mesh.trimTriangles = mesh.faces.filter(f => f.kind === 'trim').length;
      mesh.key = key; mesh.footprint = pts; mesh.role = recipe.role; mesh.x = left; mesh.y = top;
      mesh.smoke = recipe.smoke ? cached.chimneyMouths || [] : [];
      state.buildings.push(mesh); if (key && mesh.faces.length) state.keys.add(key);
      if (mesh.edge) mesh.edge = { a: { x: left + mesh.edge.a.x, y: top + mesh.edge.a.y }, b: { x: left + mesh.edge.b.x, y: top + mesh.edge.b.y } };
      const support = mesh.edge ? { ...wallSupport(mesh.edge, 0), order: state.buildings.length }
        : { x: left + (cached.center?.x ?? local.reduce((s, p) => s + p.x, 0) / local.length), y: top + (cached.center?.y ?? local.reduce((s, p) => s + p.y, 0) / local.length), order: state.buildings.length };
      const index = state.buildings.length - 1;
      const obj = state.pool[index] || (state.pool[index] = renderObject(scene));
      mesh.obj = obj; mesh.support = support; obj._lowpolyFaces = mesh.faces; obj._cull = null;
      obj._noInk = !!cached.noInk; obj._wreck = recipe.shape === 'wreck';
      obj._roguePalette = recipe.shape !== 'wreck' && typeof RogueObjects !== 'undefined' && RogueObjects.enabled;
      mesh.objFlags = { noInk: obj._noInk, wreck: obj._wreck, roguePalette: obj._roguePalette };
      for (const face of mesh.faces) {
        if (cached.authored) {
          face.flat = face.color ?? 0xffffff; face.support = support; face.texture = face.texture || texture;
          face.x = left; face.y = top; face.projected = face.points.map(() => ({})); state.faces.push(face); continue;
        }
        const roofTone = face.tileCap && texture.roofTone != null ? mix(texture.roofTone, 0x2a2229, .12) : recipe.roof;
        if (face.footprintBorder) face.color = WRECK_BORDER.color;
        else if (face.castShadow) face.color = 0x9b9eaa;
        else if (face.debris || (face.interior || face.wreckMasonry) && recipe.shape === 'wreck') face.color = 0xffffff;
        else if (face.rim) face.color = mix(roofTone, 0xf3e6c8, .5);
        else if (face.rimShade) face.color = mix(roofTone, 0x2a2229, .22);
        else if (face.solid) face.color = roofTone;
        else if (face.wallTop) face.color = recipe.shape !== 'wreck' ? 0xffffff : face.rawUV ? LOOK.wreck.cap : LOOK.wreck.mortar;
        else if (face.rubbleTop) face.color = recipe.shape === 'wreck' ? LOOK.wreck.top : mix(recipe.body, 0xf3e6c8, .35);
        else if (face.kind === 'trim' && face.color == null) face.color = recipe.trim;
        else if (recipe.shape === 'wreck' && (face.kind === 'wall' || face.kind === 'roof') && !face.debris && !face.chimney) face.color = face.kind === 'roof' ? LOOK.wreck.roofTint : LOOK.wreck.tint;
        if (face.chimney && recipe.role === 'blacksmith' && face.color !== LOOK.chimney.mouthColor) face.color = face.kind === 'wall' ? 0xffffff : recipe.body;
        face.flat = face.tileCap ? mix(recipe.roof, 0x2a2229, .12) : face.kind === 'roof' && !face.solid ? recipe.roof : face.kind === 'wall' ? (face.chimney && recipe.role !== 'blacksmith' ? LOOK.chimney.sides : recipe.body) : face.color ?? recipe.trim;
        face.preserveWalls = recipe.role === 'fort' || !!face.chimney;
        face.eaveHeight = mesh.eaveHeight ?? mesh.height; face.support = support;
        face.texture = face.footprintBorder ? borderTexture : face.interior || face.wreckMasonry || face.wallTop || face.debris ? insideTexture : texture;
        face.x = left; face.y = top; face.projected = face.points.map(() => ({})); state.faces.push(face);
      }
      return mesh;
    }
  }

  function wallSupport(edge, angle, at) {
    const WP = typeof WallPerspective !== 'undefined' ? WallPerspective : global.WallPerspective;
    if (WP && WP.wallSortPoint) return WP.wallSortPoint(edge.a, edge.b, angle, at);
    const s = Math.sin(angle), c = Math.cos(angle), a = edge.a, b = edge.b;
    const p = s * a.x + c * a.y >= s * b.x + c * b.y ? a : b; return { x: p.x, y: p.y };
  }
  function shellSupport(mesh, angle, at) {
    const ring = mesh.footprint;
    if (!at || !ring?.length) return mesh.support;
    const s = Math.sin(angle), c = Math.cos(angle), column = c * at.x - s * at.y;
    let best = null, depth = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], ax = c * a.x - s * a.y, bx = c * b.x - s * b.y;
      if (column < Math.min(ax, bx) - 1e-8 || column > Math.max(ax, bx) + 1e-8) continue;
      const point = wallSupport({ a, b }, angle, at), d = s * point.x + c * point.y;
      if (d > depth) { best = point; depth = d; }
    }
    return best || { x: ring.reduce((v, p) => v + p.x, 0) / ring.length, y: ring.reduce((v, p) => v + p.y, 0) / ring.length };
  }
  function offset(scene, x, y) {
    const state = scene._lowpoly; if (!state) return;
    state.offsetX = x; state.offsetY = y; update(scene);
  }
  function update(scene) {
    const state = scene._lowpoly; if (!state) return;
    const visible = state.enabled && active(scene) && (scene.depth ?? 0) === 0;
    const angle = scene.mapRot || 0;
    const feet = scene.playerScreen ? scene.playerScreen() : null;
    const at = feet ? { x: feet.x - state.offsetX, y: feet.y - state.offsetY } : null;
    for (const mesh of state.buildings) {
      const obj = mesh.obj; obj.visible = visible;
      const w = mesh.edge ? wallSupport(mesh.edge, angle, at) : shellSupport(mesh, angle, at);
      mesh.support.x = w.x; mesh.support.y = w.y;
      mesh.support.depth = Math.sin(angle) * w.x + Math.cos(angle) * w.y;
      obj.setPosition(state.offsetX, state.offsetY);
      obj._huAnchor.x = mesh.support.x + state.offsetX;
      obj._huAnchor.y = mesh.support.y + state.offsetY;
    }
    const changed = state.angle !== angle; state.angle = angle;
    if (changed) {
      const c = Math.cos(angle), s = Math.sin(angle), k = LOOK.heightScale;
      for (const face of state.faces) {
        const pts = face.points, proj = face.projected;
        if (face.projAngle === angle) {
          const dx = face.x - face.projX, dy = face.y - face.projY;
          if (dx || dy) {
            for (let i = 0; i < proj.length; i++) { proj[i].x += dx; proj[i].y += dy; }
            face.depth += s * dx + c * dy; face.projX = face.x; face.projY = face.y;
          }
          face.support.depth = s * face.support.x + c * face.support.y;
          continue;
        }
        let depth = 0, lift = 0;
        for (let i = 0; i < pts.length; i++) { const p = pts[i], v = proj[i]; v.x = face.x + p.x - s * p.z * k; v.y = face.y + p.y - c * p.z * k; v.u = p.tu; v.v = p.tv; depth += s * (face.x + p.x) + c * (face.y + p.y); lift += p.z; }
        if (!face.sourceArt && ((face.kind === 'trim' && !face.facadeDoor && !face.rawUV) || face.solid)) for (let i = 0; i < proj.length; i++) { proj[i].u = 510 / 512; proj[i].v = 126 / 512; }
        face.support.depth = s * face.support.x + c * face.support.y;
        face.depth = depth / 3 + (face.sourceArt ? lift / 9 : 0);
        if (!face.sourceArt && ((face.kind === 'wall' && (!face.interior || face.edge != null)) || (face.kind === 'trim' && face.wallDirection))) { const a = pts[0], b = pts[1], dx = face.wallDirection?.x ?? b.x - a.x, dy = face.wallDirection?.y ?? b.y - a.y, len = Math.hypot(dx, dy) || 1; face.light = .76 + .23 * (c * dx - s * dy) / -len; }
        face.visible = cross(proj[0], proj[1], proj[2]) > 1e-8;
        face.projAngle = angle; face.projX = face.x; face.projY = face.y;
      }
      for (const mesh of state.buildings) {
        if (mesh.sortedAngle !== angle) {
          mesh.faces.sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0) || a.depth - b.depth);
          mesh.visibleTriangles = mesh.faces.filter(f => f.visible).map(f => f.projected);
          mesh.sortedAngle = angle;
        }
        let l = Infinity, t = Infinity, r = -Infinity, d = -Infinity;
        for (const f of mesh.faces) { const proj = f.projected; for (let i = 0; i < proj.length; i++) { const p = proj[i]; if (p.x < l) l = p.x; if (p.x > r) r = p.x; if (p.y < t) t = p.y; if (p.y > d) d = p.y; } }
        const box = mesh.obj._cull || (mesh.obj._cull = { left: 0, top: 0, right: 0, bottom: 0 });
        box.left = l; box.top = t; box.right = r; box.bottom = d;
        if (!scene.worldContainer) mesh.obj.setDepth(mesh.ground ? -Infinity : mesh.support.depth);
      }
      if (!scene.worldContainer) scene.buildingWallContainer.sort('depth');
    }
    state.coversPlayer = visible && typeof Render !== 'undefined' && !!Render.buildingCoversPlayer && state.buildings.some(mesh =>
      mesh.role !== 'wreck' && Render.buildingCoversPlayer(scene, mesh.key, mesh.footprint, mesh.visibleTriangles || [], mesh.support, { x: state.offsetX, y: state.offsetY }));
  }
  function smokeMouths(scene) {
    const state = scene._lowpoly; if (!state || !state.enabled || !active(scene) || (scene.depth ?? 0) !== 0) return [];
    const angle = scene.mapRot || 0, c = Math.cos(angle), s = Math.sin(angle), k = LOOK.heightScale, out = [];
    for (const mesh of state.buildings) for (const m of mesh.smoke) out.push({ x: mesh.x + m.x - s * m.z * k + (state.offsetX || 0), y: mesh.y + m.y - c * m.z * k + (state.offsetY || 0), alpha: mesh.obj?.alpha ?? 1 });
    return out;
  }
  function worldPieces(scene) {
    const state = scene._lowpoly; if (!state || !state.enabled || !active(scene) || (scene.depth ?? 0) !== 0) return [];
    update(scene);
    const anchor = viewAnchorWorldM(scene);
    return state.buildings.map(mesh => ({
      sprite: mesh.obj, rank: 1, layer: typeof WorldLayers === 'undefined' ? undefined : (mesh.ground ? WorldLayers.GROUND_DECAL : WorldLayers.STANDING_PROP),
      groundY: anchor.y + (mesh.obj._huAnchor.y - scene.viewCenterY) * scene.cellM / CELL_PX
    }));
  }
  function clear(scene) {
    const state = scene._lowpoly; if (!state) return;
    state.enabled = false; state.coversPlayer = false; state.faces = []; state.buildings = []; state.keys.clear(); state.kept = state.keeping = null;
    for (const obj of state.pool) { obj.visible = false; obj._lowpolyFaces = []; }
  }
  const covers = (scene, o) => active(scene) && (scene.depth ?? 0) === 0 && scene._lowpoly?.enabled && !!scene._lowpoly?.keys.has(o.id);
  global.BuildingLowPoly = { prepareRogueWreck, placeShell, authoredOutline, LOOK, DOOR, streetDoor, edgeDoor, ringEdgeNearest, doorFaces, atlasFaces, ROLES, recipeFor, specialGeometry, interiorGeometry, geometry, triangulate, active, begin, add, update, offset, worldPieces, smokeMouths, clear, covers };
})(window);
