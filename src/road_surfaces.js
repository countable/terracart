// Fixed MD/LG surfaces. These follow road class and restoration, never variant
// assignment. Native ground grain and rune rows are baked offline by
// tools/build_road_surfaces.py; rebuilds never read image pixels.
(function (global) {
  'use strict';
  const TILE_PX = 128;
  const MATERIAL_FRAME = { md: [0, 1], lg: [2, 3] };
  // Each weathered frame's mean opaque colour, measured offline from
  // surfaces.png (rebuilds never read pixels). Street-name labels take
  // their ink from it (RoadOverlay.labelInk); re-measure when the atlas changes.
  const MEAN_COLOR = { md: '#776f60', lg: '#1f2e2e' };
  const materials = new Map();

  function familyFor(tags) {
    const WG = global.WorldGen;
    if (!WG) return null;
    const tier = WG.classifyLine('transportation', tags || {});
    return tier === WG.T.ROAD_MD ? 'md' : tier === WG.T.ROAD_LG ? 'lg' : null;
  }
  function setSource(source) {
    materials.clear();
    if (!source || typeof document === 'undefined') return;
    for (const [family, frames] of Object.entries(MATERIAL_FRAME)) {
      for (let state = 0; state < 2; state++) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = TILE_PX;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(source, frames[state] * TILE_PX, 0, TILE_PX, TILE_PX, 0, 0, TILE_PX, TILE_PX);
        materials.set(`${family}:${!!state}`, canvas);
      }
    }
  }
  function tile(family, restored) {
    return materials.get(`${family}:${!!restored}`) || null;
  }

  global.RoadSurfaces = { TILE_PX, MEAN_COLOR, familyFor, setSource, tile };
})(window);
