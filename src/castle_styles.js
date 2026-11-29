// One material family for each castle's tower, ramparts and courtyard.
// Identity is stable across tile loads; restoration changes its condition only.
(function (global) {
  const variants = [
    { id: 'citadel', name: 'Citadel', floor: 0xaaa7a4,
      stone: { LITE: 0xc4c0bb, BODY: 0x999795, FACE: 0x858487, SIDE: 0x797a80, SHADOW: 0x5b5d67, DARK: 0x393d49 },
      rampart: { merlons: 4, toothHeight: 3, wallHeight: 10, topDepth: 3.6 } },
    { id: 'ruin', name: 'Bastion', guards: false, questType: 'hunt', floor: 0xa6a087,
      stone: { LITE: 0xbdb9a4, BODY: 0x959a85, FACE: 0x858c79, SIDE: 0x747e6c, SHADOW: 0x596957, DARK: 0x384b3f },
      rampart: { merlons: 4, toothHeight: 2.5, wallHeight: 10, topDepth: 3.6, broken: true } },
    { id: 'bastion', name: 'Intact Bastion', guards: false, questType: 'kill', floor: 0xc3b597,
      stone: { LITE: 0xd4cbb7, BODY: 0xb7aa91, FACE: 0xa2977f, SIDE: 0x968b77, SHADOW: 0x756d5d, DARK: 0x4f4a41 },
      rampart: { merlons: 4, toothHeight: 3, wallHeight: 10, topDepth: 3.6 } },
    { id: 'archive', name: 'Old Archive Court', guards: false, questType: 'deliver', questTypes: ['deliver', 'luxury'], floor: 0xb3a88c,
      stone: { LITE: 0xc6bca5, BODY: 0xa49c88, FACE: 0x928b7b, SIDE: 0x827e72, SHADOW: 0x656559, DARK: 0x444a43 },
      rampart: { merlons: 4, toothHeight: 2.5, wallHeight: 10, topDepth: 3.6, woodTop: true } },
  ];
  const wood = { LITE: 0xc2a16b, BODY: 0x967549, FACE: 0x80613e, SHADOW: 0x624e37, DARK: 0x423b2d };
  const ids = variants.map(v => v.id);
  const cache = new Map();
  // The castle key's FNV-1a hash: every per-castle draw below reads its own
  // bits of it — the style the low two, the Archive's job bit 2, the guard
  // for hire bits 3 and up.
  function keyHash(key) {
    let h = 0x811c9dc5;
    for (const ch of String(key)) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
    return h >>> 0;
  }
  function variantFor(key) {
    if (ids.includes(key)) return key;
    return ids[keyHash(key || 'castle') % ids.length];
  }
  // Quest selection uses a hash bit above the two style bits. Reusing the
  // low parity bit would give every Archive the same job. The four styles
  // and their hash assignment remain unchanged, including existing saves.
  function questTypeFor(key, variant) {
    const style = variants.find(v => v.id === variantFor(variant || key));
    if (!style.questTypes || ids.includes(key)) return style.questType || null;
    return style.questTypes[(keyHash(key) >>> 2) % style.questTypes.length];
  }
  // THE GUARD FOR HIRE (owner, Nov 2026: "some restored castles should offer
  // mercenaries"): one castle in MERCENARY_ONE_IN, any style, picked by the
  // key's hash above the style and job bits so it cuts across both. Only a
  // claimed castle ever offers it (Houses.castleHiresMercenaries).
  const MERCENARY_ONE_IN = 3;
  function hiresMercenaries(key) {
    return !!key && (keyHash(key) >>> 3) % MERCENARY_ONE_IN === 0;
  }
  // A shared, pure condition treatment, already baked into every returned
  // colour. Callers must not apply the general building wash a second time.
  function weathered(c, floor = false) {
    const r = c >> 16, g = (c >> 8) & 255, b = c & 255;
    // Floors get a small additional lift so the masonry reads against them.
    const lift = floor ? 0.08 : 0;
    return (Math.round(r * (0.80 + lift)) << 16)
      | (Math.round(g * (0.82 + lift)) << 8) | Math.round(b * (0.78 + lift));
  }
  function get(keyOrVariant, claimed = true) {
    const id = variantFor(keyOrVariant), key = `${id}:${claimed ? 1 : 0}`;
    if (cache.has(key)) return cache.get(key);
    const source = variants.find(v => v.id === id);
    const paint = c => claimed ? c : weathered(c);
    const palette = p => Object.freeze(Object.fromEntries(Object.entries(p).map(([k, c]) => [k, paint(c)])));
    const value = Object.freeze({ id, name: source.name, guards: source.guards !== false, questType: source.questType || null,
      floor: claimed ? source.floor : weathered(source.floor, true),
      stone: palette(source.stone), wood: palette(wood),
      // Merlons retain their along-wall length; their depth follows the cap.
      rampart: Object.freeze({ woodTop: false, broken: false, ...source.rampart,
        toothWidth: 6 }),
      towerFrame: ids.indexOf(id) });
    cache.set(key, value);
    return value;
  }
  // Visual families are independent of the historical four hash/quest slots.
  // Old ruin sites keep their hunt jobs and IDs, but use Bastion architecture.
  const renderFamilies = Object.freeze({
    citadel: { wall: 0x747985, side: 0x59616f, top: 0xe2d2b4, base: 0x454e5b,
      floor: 0xc5b18a, roof: 0x73818b, roofSide: 0x56616b, roofBack: 0x73818b, roofLight: 0x85919b, door: 0x303941,
      accent: 0xffd575, towerWidth: 32, towerHeight: 40, keepHeight: 48, roofHeight: 0 },
    bastion: { wall: 0xc4a374, side: 0x96754e, top: 0xf7d9a7, base: 0x786447,
      floor: 0xd3b081, roof: 0xbba57a, roofSide: 0xa58d66, roofBack: 0xbba57a, roofLight: 0xceba93, door: 0x554737,
      accent: 0xb84731, towerWidth: 36, towerHeight: 32, keepHeight: 42, roofHeight: 0 },
    archive: { wall: 0xd0bfa0, side: 0xa28e70, top: 0xf6e5c4, base: 0x7c6c55,
      floor: 0xd0bc94, roof: 0x2a7186, roofSide: 0x28677b, roofBack: 0x347e92, roofLight: 0x4b8ea0, door: 0x3e4748,
      accent: 0xb7a06c, towerWidth: 32, towerHeight: 30, keepHeight: 40, roofHeight: 12 },
  });
  const renderCache = new Map();
  function renderStyle(key, active = true) {
    const legacy = variantFor(key), id = legacy === 'ruin' ? 'bastion' : legacy;
    const cacheKey = `${id}:${active ? 1 : 0}`;
    if (renderCache.has(cacheKey)) return renderCache.get(cacheKey);
    const source = renderFamilies[id], value = { id, active: !!active };
    value.masonrySlot = { citadel: [9, 3], bastion: [4, 10], archive: [14, 13] }[id][active ? 1 : 0];
    value.towerMasonrySlot = id === 'archive' ? (active ? 11 : 12) : value.masonrySlot;
    // A 128-unit motif occupies exactly 64 of the tile's 112 atlas texels.
    value.masonryRepeatFraction = 4 / 7;
    value.masonryLightGain = 1.25;
    value.masonryWeatheredCompensation = 1.2;
    value.paving = Object.freeze(id === 'citadel'
      ? { key: 'fdr', scale: 1.5, alpha: active ? .28 : .16 }
      : { key: `fdr-${id}`, scale: 1, alpha: active ? 1 : .55 });
    for (const field of ['wall', 'side', 'top', 'base', 'floor', 'roof', 'roofSide', 'roofBack', 'roofLight', 'door', 'accent'])
      value[field] = active ? source[field] : weathered(source[field], field === 'floor');
    if (!active) {
      value.base = id === 'citadel' ? 0x262f3b : 0x555d42;
      if (id === 'citadel') { value.wall = 0x434956; value.side = 0x343c47; value.top = 0x92969b; value.door = 0x242c36; }
      value.accent = id === 'citadel' ? 0xa52e34 : id === 'bastion' ? weathered(source.accent) : 0x827657;
    }
    value.heraldry = id === 'citadel' ? (active ? 0xa66b20 : 0xf4ead6)
      : active ? source.top : weathered(source.top, true);
    // Citadel wreck coping turns slate-grey, but its inset paving remains
    // sandstone. Preserve that material separately from the crown's tint.
    value.deck = id === 'citadel' && !active ? weathered(source.top, true) : value.top;
    value.geometry = Object.freeze({ towerWidth: source.towerWidth, towerHeight: source.towerHeight,
      keepHeight: source.keepHeight, wallHeight: 24, merlonPitch: 16, merlonWidth: 9.6, merlonHeight: 5.6, roofHeight: source.roofHeight });
    const style = Object.freeze(value); renderCache.set(cacheKey, style); return style;
  }
  global.CastleStyles = Object.freeze({ TOWER_WIDTH: 32, TOWER_HEIGHT: 48, TURRET_STYLE: 'bastion', ids: Object.freeze(ids), renderStyle, variantFor, questTypeFor, MERCENARY_ONE_IN, hiresMercenaries, get });
})(window);
