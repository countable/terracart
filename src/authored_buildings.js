/* Reviewed building skins and landmark shells, prepared from source artwork. */
(function (root) {
  'use strict';
  const STEAM_BUILDERS = { steam_blacksmith: SteamBlacksmith, steam_wizard: SteamWizard };
  const specialBuilder = key => STEAM_BUILDERS[key] || (SPECS[key]?.city ? CityBuildings : null);
  const SPECS = {
    dreamland_house: { label: 'Dreamland · native village house', image: 'house.png', crop: [0, 0, 64, 110], left: 0, right: 64, base: 110, eave: 80, peak: 48, back: 32, backPeak: 0, center: 32, depth: 48, wall: [6, 82, 16, 26], posts: [2, 7, 57, 62], bands: [80, 84, 104, 110], door: [32, 80, 16, 30] },
    ...CityBuildings.specs,
    ...Object.fromEntries(Object.entries(STEAM_BUILDERS).map(([key, helper]) => [key, helper.spec])),
    ...(typeof FlatBuildings !== 'undefined' ? FlatBuildings.specs : {}),
    wizard: WizardTower.spec,
    pp_brick: { label: 'Pixel Plains · brick cottage', ppType: 'brick', image: 'pp-brick-red.png', crop: [0, 0, 96, 80], left: 0, right: 96, base: 80, eave: 48, peak: 0, depth: 48, sideRidge: true, wall: [8, 50, 16, 28], posts: [3, 8, 88, 93], bands: [48, 53, 72, 80], door: [35, 55, 26, 25] },
    pp_plaster: { label: 'Pixel Plains · plaster cottage', ppType: 'plaster', image: 'pp-plaster-red.png', crop: [0, 0, 96, 80], left: 0, right: 96, base: 80, eave: 48, peak: 0, depth: 48, sideRidge: true, wall: [12, 50, 16, 28], posts: [3, 8, 88, 93], bands: [48, 53, 72, 80], door: [35, 55, 26, 25] },
    pp_cabin: { label: 'Pixel Plains · timber cabin', ppType: 'cabin', image: 'pp-cabin-red.png', crop: [0, 0, 96, 112], left: 0, right: 96, base: 112, eave: 80, peak: 56, back: 26, backPeak: 2, center: 48, depth: 54, wall: [12, 85, 24, 24], posts: [4, 10, 86, 92], bands: [80, 84, 106, 112], door: [36, 90, 24, 22] },
    market: { label: 'Market · approved artwork', image: 'house_market.png', crop: [0, 0, 106, 94], left: 0, right: 90, base: 94, eave: 57, peak: 1, depth: 56, sideRidge: true, wall: [40, 59, 12, 33], posts: [2, 8, 84, 90], bands: [57, 61, 83, 94], door: [17, 63, 16, 23], chimney: true },
    trader: { label: 'Trader · approved artwork', image: 'house_trader.png', crop: [0, 0, 76, 98], left: 0, right: 76, base: 98, eave: 74, peak: 54, back: 52, backPeak: 32, center: 38, depth: 22, wall: [13, 87, 20, 9], posts: [3, 9, 67, 73], bands: [74, 82, 88, 98], door: [48, 80, 19, 18], rearHouse: true, chimney: true },
    com: { label: 'House · com_houses_05', image: 'com_houses_05.png', crop: [160, 4, 64, 92], left: 160, right: 224, base: 96, eave: 76, peak: 60, back: 20, backPeak: 4, center: 192, depth: 56, wall: [168, 76, 16, 20], posts: [161, 165, 218, 222], bands: [76, 80, 96], door: [192, 76, 16, 20] },
    fdr: { label: 'Blacksmith · FDR_Blacksmith', image: 'FDR_Blacksmith.png', crop: [112, 0, 112, 128], left: 112, right: 224, base: 112, eave: 48, peak: 0, depth: 48, sideRidge: true, wall: [120, 48, 24, 64], posts: [113, 118, 217, 222], bands: [48, 76, 80, 104, 108, 112], door: [155, 80, 26, 26], porch: true }
  };
  const P = (x, y, z) => ({ x, y, z });
  const imageKey = key => 'authored_source_' + key;
  const specFor = key => SPECS[key];

  // Extend opaque artwork to the physical shell boundary. Sprite transparency is
  // a cutout convention, not a different material at wall and roof corners.
  function extendSourceEdges(image, spec, key) {
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.drawImage(image, 0, 0);
    const [x, y, w, h] = spec.crop, data = ctx.getImageData(x, y, w, h), p = data.data;
    const queue = new Int32Array(w * h), seen = new Uint8Array(w * h); let head = 0, tail = 0;
    for (let i = 0; i < w * h; i++) if (p[i * 4 + 3] >= (spec.city ? 250 : 1)) { seen[i] = 1; queue[tail++] = i; }
    while (head < tail) {
      const i = queue[head++], ix = i % w;
      for (const j of [ix ? i - 1 : -1, ix < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= w * h || seen[j]) continue;
        seen[j] = 1; queue[tail++] = j;
        for (let k = 0; k < 3; k++) p[j * 4 + k] = p[i * 4 + k];
        p[j * 4 + 3] = 255;
      }
    }
    ctx.putImageData(data, x, y);
    if (key === 'pp_plaster') {
      const H = spec.base - spec.eave;
      ctx.drawImage(canvas, spec.posts[0] + 1, spec.eave, 1, H, spec.left, spec.eave, spec.posts[0] - spec.left + 1, H);
      ctx.drawImage(canvas, spec.posts[3] - 2, spec.eave, 1, H, spec.posts[3] - 1, spec.eave, spec.right - spec.posts[3] + 1, H);
    }
    return canvas;
  }

  function material(s, key) {
    const name = 'authored:' + imageKey(key);
    if (s.textures.exists(name)) return s.textures.get(name);
    const t = s.textures.createCanvas(name, 512, 1024), c = t.getContext();
    c.imageSmoothingEnabled = false; c.clearRect(0, 0, 512, 1024);
    const im = extendSourceEdges(s.textures.get(imageKey(key)).getSourceImage(), SPECS[key], key);
    if (specialBuilder(key)) {
      specialBuilder(key).prepare(c, im, SPECS[key], key);
      t.refresh(); t.setFilter(Phaser.Textures.FilterMode.NEAREST); return t;
    }
    if (key === 'wizard') {
      WizardTower.prepare(c, im);
      t.refresh(); t.setFilter(Phaser.Textures.FilterMode.NEAREST); return t;
    }
    c.drawImage(im, 0, 16);
    if (SPECS[key].flatRoof && typeof FlatBuildings !== 'undefined') {
      FlatBuildings.prepare(c, im, SPECS[key], key);
      t.refresh(); t.setFilter(Phaser.Textures.FilterMode.NEAREST); return t;
    }
    const r = SPECS[key].wall;
    for (let yy = 616; yy < 744; yy += r[3]) for (let x = 0; x < 256; x += r[2]) c.drawImage(im, ...r, x, yy, r[2], r[3]);
    prepareFootprintMaterial(c, im, SPECS[key], key);
    RoofMaterials.prepare(c, im, SPECS[key], key);
    t.refresh(); t.setFilter(Phaser.Textures.FilterMode.NEAREST); return t;
  }

  // Native 3D shells are built only for landmark models (wizard towers,
  // city landmarks, and optional review flats). Lot-outline buildings use
  // skin() directly without building or discarding a source 3D mesh.
  function buildNative(s, key) {
    const a = specFor(key);
    const builder = key === 'wizard' ? WizardTower
      : a?.flatRoof && typeof FlatBuildings !== 'undefined' ? FlatBuildings
      : specialBuilder(key);
    if (!a || !builder) return null;
    const tex = material(s, key), W = a.right - a.left, D = a.depth, H = a.base - a.eave;
    const template = { x: 450 - W / 2, y: 240 - D / 2, texture: tex, kind: 'wall', layer: 0,
      color: 0xffffff, light: 1, sourceArt: true, feature: 'body', preserveWalls: true, eaveHeight: H };
    const faces = key === 'wizard' ? builder.build(template, a) : builder.build(template, a, key, null);
    const unitScale = 16 / (a.door?.[3] || 16);
    for (const face of faces) for (const p of face.points) { p.x *= unitScale; p.y *= unitScale; p.z *= unitScale; }
    return {
      faces, height: Math.max(...faces.flatMap(f => f.points.map(p => p.z))), authoredKey: key, texture: tex,
      ring: [P(0, 0, 0), P(W * unitScale, 0, 0), P(W * unitScale, D * 2 * unitScale, 0), P(0, D * 2 * unitScale, 0)],
      noInk: true
    };
  }

  // Restored residences use pitched Pixel Plains stucco/log houses. Home
  // keeps its orange roof; ordinary residences share the yellow role palette.
  const RESIDENCES = ['pp_plaster', 'pp_cabin'];
  const residencePalette = () => 'yellow';
  const SHOP_ROOFS = { seed: 'lime', supply: 'blue', potion: 'teal', relic: 'red', pet: 'rose', book: 'plum', shop: 'blue' };
  function residenceFor(id) {
    let n = 2166136261;
    for (const c of String(id ?? '')) { n ^= c.charCodeAt(0); n = Math.imul(n, 16777619); }
    return RESIDENCES[(n >>> 0) % RESIDENCES.length];
  }
  function recipeFor(role, id, tier = 1, wizardSecond = false) {
    if (role === 'home') return { key: 'pp_cabin', palette: 'orange' };
    if (role === 'workshop') return { key: 'pp_cabin', palette: 'green' };
    if (role === 'plain') { const key = residenceFor(id); return { key, palette: residencePalette(key) }; }
    // Smithies keep their dedicated masonry workshop from the first tier.
    if (role === 'blacksmith') return { key: tier >= 4 ? 'steam_blacksmith' : 'fdr', palette: 'slate' };
    // Other first-tier businesses share the white cottage.
    const shopPalette = role === 'trader' ? 'green' : SHOP_ROOFS[role];
    if (tier === 1 && shopPalette) return { key: 'pp_plaster', palette: shopPalette };
    if (role === 'trader') return { key: 'trader', palette: 'green' };
    if (role === 'wizard') return { key: wizardSecond ? 'steam_wizard' : 'wizard', palette: 'purple' };
    if (role === 'fort' || role === 'delivery') return { key: 'city_storefront', palette: 'copper' };
    if (SHOP_ROOFS[role]) return { key: ['supply', 'relic', 'book'].includes(role) ? 'city_storefront' : 'market', palette: SHOP_ROOFS[role] };
    return null;
  }

  // One record per texture manager: `variants` is every model/skin the world
  // can ask for (id = key:palette), `models` the landmark shells built so far,
  // `skins` the lot-outline skins prepared so far.
  const caches = new WeakMap();
  function register(scene, review) {
    let cache = caches.get(scene.textures);
    if (!cache) caches.set(scene.textures, cache = { models: new Map(), skins: new Map(), variants: new Map(), native: new Map(), review: false, sources: null });
    if (cache.variants.size && (!review || cache.review)) return cache;
    const { variants } = cache;
    for (const key of RESIDENCES) { const palette = residencePalette(key); variants.set(key + ':' + palette, { key, palette }); }
    for (const role of ['home', 'workshop', 'blacksmith', 'trader', 'wizard', 'fort', 'delivery', ...Object.keys(SHOP_ROOFS)])
      for (const tier of [1, 2, 4]) for (const second of [false, true]) {
        const r = recipeFor(role, '', tier, second); variants.set(r.key + ':' + r.palette, r);
      }
    if (review) {
      for (const [key, spec] of Object.entries(SPECS)) if (spec.ppFlat) variants.set(key + ':native', { key, palette: 'native' });
      cache.review = true;
    }
    return cache;
  }

  function modelFor(scene, id) {
    const cache = caches.get(scene.textures);
    if (!cache) return null;
    const built = cache.models.get(id);
    if (built) return built;
    const variant = cache.variants.get(id);
    if (!variant) return null;
    const { key, palette } = variant;
    if (!scene.textures.exists(imageKey(key))) return null;
    if (!cache.native.has(key)) cache.native.set(key, buildNative(scene, key));
    const native = cache.native.get(key);
    if (!native) return null;
    const model = { ...native, faces: native.faces.map(face => ({ ...face })) };
    AuthoredRoofPalette.prepare(scene, model.texture, model, palette, cache.sources);
    cache.models.set(id, model);
    return model;
  }

  function warm(scene) {
    const cache = caches.get(scene.textures);
    if (!cache) return false;
    for (const [id, { key, palette }] of cache.variants) {
      if (OUTLINE_EXEMPT.has(key)) {
        if (!cache.models.has(id) && modelFor(scene, id)) return true;
      } else if (!cache.skins.has(id) && skin(scene, key, palette)) return true;
    }
    return false;
  }

  function prepare(scene, { review = true, defer = false } = {}) {
    const cache = register(scene, review);
    if (defer) return;
    cache.sources = new WeakMap();
    try { while (warm(scene)); } finally { cache.sources = null; }
  }

  function build(scene, key, palette) {
    const native = modelFor(scene, key + ':' + palette);
    if (!native) return null;
    return { ...native, ring: native.ring.map(p => ({ ...p })), faces: native.faces.map(f => ({ ...f, points: f.points.map(p => ({ ...p })), projected: f.points.map(() => ({})) })) };
  }

  // THE LOT IS THE BUILDING. Walls stand on the lot's own outline and the
  // roof covers it (BuildingLowPoly.authoredOutline); a reviewed model lends
  // only its skin, read from the regions its material already bakes: the
  // doorless facade row, the tiled roof, the door and a plain wall texel.
  // Wizard towers keep their whole shells (OUTLINE_EXEMPT).
  const DOOR_HEIGHT = 13, OUTLINE_EXEMPT = new Set(['wizard', 'steam_wizard', 'city_gearhouse']);
  const SKIN_OVERRIDES = {
    // The workshop's own inferred-wall and copper-tile regions.
    steam_blacksmith: { facade: { v: 400, rows: 76, period: 102 }, roof: { u: 256, v: 500, w: 252, h: 256 } },
    // Clear of the original deck art drawn at the region's top-left.
    city_storefront: { roof: { u: 256, v: 704, w: 220, h: 132 } }
  };

  function skin(scene, key, palette) {
    const a = SPECS[key];
    if (!a || OUTLINE_EXEMPT.has(key)) return null;
    const cache = caches.get(scene.textures), id = key + ':' + palette;
    if (cache?.skins.has(id)) return cache.skins.get(id);
    if (!scene.textures.exists(imageKey(key))) return null;
    const tex = material(scene, key);
    AuthoredRoofPalette.prepare(scene, tex, { authoredKey: key, faces: [] }, palette, cache?.sources);
    const o = SKIN_OVERRIDES[key] || {}, period = roofTilePeriod(key) || [240, 240];
    const [du, dv, dw, dh] = specialBuilder(key) || a.flatRoof ? a.door : facadeDoorRect(a, key);
    const result = {
      key, spec: a, texture: tex, template: { texture: tex }, texel: DOOR_HEIGHT / dh,
      flat: !!a.flatRoof || (!!a.city && !a.gabled),
      roofRise: key === 'fdr' ? a.depth / 2 * DOOR_HEIGHT / dh : undefined,
      chimneys: ['fdr', 'steam_blacksmith'].includes(key) ? { count: 1, scale: 1.45, flare: 1.12 } : null,
      gable: key === 'fdr' ? { u: 0, v: 640, w: 32, h: 16 } : undefined,
      facade: o.facade || { v: 900, rows: a.base - a.eave },
      roof: o.roof || { u: 256, v: 616, w: a.flatRoof ? 224 : period[0], h: a.flatRoof ? 240 : period[1] },
      door: { u: du, v: dv + 16, w: dw, h: dh, bottom: a.base - dv - dh },
      wall: [a.wall[0] + a.wall[2] / 2, a.wall[1] + 16 + a.wall[3] / 2],
      ...(key === 'dreamland_house' ? { trim: [3.5, 100.5], gableWindow: { u: 24, v: 72, w: 16, h: 20, bottom: 5 } } : {}),
      recolor: faces => AuthoredRoofPalette.prepare(scene, tex, { authoredKey: key, faces }, palette)
    };
    if (cache) cache.skins.set(id, result);
    return result;
  }

  root.AuthoredBuildings = { SPECS, RESIDENCES, SHOP_ROOFS, recipeFor, prepare, warm, build, skin };
})(typeof window !== 'undefined' ? window : globalThis);
