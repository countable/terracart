// Small retained solids for the map. All detail lives on world-space surfaces,
// so a compass turn reveals the other sides instead of turning a flat picture.
(function (global) {
  'use strict';
  function polygon(faces, points) {
    for (let i = 1; i < points.length - 1; i++) faces.push({ points: [points[0], points[i], points[i + 1]] });
  }
  function crate(options) {
    const { x = 0, y = 0, width = 13, depth = width, height = 6 } = options;
    const points = [{ x: x - width / 2, y: y - depth / 2 }, { x: x + width / 2, y: y - depth / 2 },
      { x: x + width / 2, y: y + depth / 2 }, { x: x - width / 2, y: y + depth / 2 }];
    const faces = [];
    polygon(faces, points.slice().reverse().map(p => ({ ...p, z: 0 })));
    for (let i = 0; i < 4; i++) {
      const a = points[i], b = points[(i + 1) % 4];
      polygon(faces, [{ ...a, z: 0 }, { ...b, z: 0 }, { ...b, z: height }, { ...a, z: height }]);
    }
    polygon(faces, points.map(p => ({ ...p, z: height })));
    return { points, bottom: 0, top: height, colors: { face: 0x96734c, top: 0xb69a70 }, materialFaces: faces };
  }
  const ATLAS = { key: 'prop_materials', size: 256, stride: 20, padding: 2, columns: 8 };
  function uv(slot, u, v) {
    // Stay inside texel centres. Padded copies guard both renderers from bleed.
    return { u: (slot % ATLAS.columns * ATLAS.stride + 2.5 + u * 15) / ATLAS.size,
      v: (Math.floor(slot / ATLAS.columns) * ATLAS.stride + 2.5 + v * 15) / ATLAS.size };
  }
  function geometry(kind, options = {}) {
    const mesh = crate(options);
    const { x = 0, y = 0, width = 13, depth = width, height = 6, frame = 0 } = options;
    // The approved sprite owns planks and trim; surface detail comes from the atlas.
    for (const face of mesh.materialFaces) {
      const [a, b, c] = face.points;
      const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, ac = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
      const normal = { x: ab.y * ac.z - ab.z * ac.y, y: ab.z * ac.x - ab.x * ac.z, z: ab.x * ac.y - ab.y * ac.x };
      const top = Math.abs(normal.z) >= Math.max(Math.abs(normal.x), Math.abs(normal.y));
      const sideX = Math.abs(normal.x) > Math.abs(normal.y);
      const slot = Math.min(3, Math.max(0, frame)) * 2 + (top ? 1 : 0);
      face.materialSlot = slot;
      face.color = top ? 0xffffff : 0xe8e8e8;
      face.points = face.points.map(p => {
        const u = top || !sideX ? (p.x - x) / width + .5 : (p.y - y) / depth + .5;
        const v = top ? (p.y - y) / depth + .5 : 1 - p.z / height;
        return { x: p.x, y: p.y, z: p.z, ...uv(slot, Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v))) };
      });
    }
    mesh.topOutline = outline(mesh.materialFaces);
    return mesh;
  }
  // The ink of a closed solid (WallPerspective's topOutline): retain the
  // triangle adjacency once. At each heading only an edge separating a
  // visible face from a hidden face can belong to the outer silhouette.
  // Shared by the crates here and the fingerposts (StreetSigns.mesh).
  function outline(faces, color = 0x000000, width = 1) {
    const edges = new Map(), key = p => `${p.x},${p.y},${p.z}`;
    for (const face of faces) for (let i = 0; i < 3; i++) {
      const a = key(face.points[i]), b = key(face.points[(i + 1) % 3]);
      const id = [a, b].sort().join('|');
      if (!edges.has(id)) edges.set(id, []);
      edges.get(id).push({ face, a: i, b: (i + 1) % 3 });
    }
    return { width, color, edges: [...edges.values()] };
  }
  global.PropLowPoly = { ATLAS, geometry, outline };
})(window);
