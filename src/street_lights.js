// Street lamp silhouettes and emitter rules share one declarative spec table.
// Restoration still controls every light; themed art never creates a second light source.
const StreetLights = (() => {
  const LAMP_SPECS = {
    hanging_lantern: { scale: 1.25, rise: .55, offset: .25, glass: [17, 12, 24, 19], variants: ['hedgerow', 'trade'] },
    wooden_lantern:  { scale: 1.25, rise: .65, offset: .12, glass: [9, 10, 16, 20],  variants: ['lantern'] },
    fire_pedestal:   { scale: 1.2,  rise: .65, offset: 0,   flame: (x, y, r, g, b) => r >= 200 && b < 160, variants: ['pilgrim'] },
    green_orb:       { scale: 1.2,  rise: .65, offset: 0,   glass: [3, 2, 13, 11],   variants: ['poison_path', 'confusion_path'] },
    street_lantern:  { scale: 1,    rise: 1,   offset: 0,   glass: [5, 12, 11, 18],  bakeLit: true, variants: ['parkpath'] },
    tall_lantern:    { scale: .48,  rise: 1,   offset: 0,   glass: [17, 10, 32, 27], variants: ['promenade'] },
    paired_candles:  { scale: 2,    rise: .44, offset: 0,   flame: (x, y) => y < 6,  variants: ['golden_path'] },
    flame_pillar:    { scale: 1.3,  rise: .69, offset: 0,   flame: (x, y, r) => r === 255, variants: ['burned'] },
    upright_flame:   { scale: 1.2,  rise: .71, offset: 0,   flame: (x, y, r) => r >= 240, variants: ['fire_path', 'barricade'] },
  };
  const ART = {}, VARIANTS = {};
  for (const [name, s] of Object.entries(LAMP_SPECS)) {
    ART[name] = { scale: s.scale, rise: s.rise, offset: s.offset };
    for (const v of s.variants) VARIANTS[v] = name;
  }
  const inRect = (rect, x, y) => rect && x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3];
  const forVariant = variant => VARIANTS[variant] || null;
  const art = o => !o.suppressed && ART[o._streetArt] || null;
  const key = o => art(o) ? 'street_decor_' + o._streetArt + (o.lit ? '' : '_unlit') : o.lit ? 'rogue_lamp' : 'rogue_lamp_unlit';
  const scale = o => art(o)?.scale || 1.25;
  const after = sprite => { sprite.clearTint?.(); };
  function statePixels(data, width, name, lit) {
    const spec = LAMP_SPECS[name];
    if (!spec) return data;
    const { glass, flame, bakeLit } = spec;
    const height = data.length / 4 / width, rows = [];
    if (!lit && flame) {
      for (let y = 0; y < height; y++) rows.push([Infinity, -Infinity]);
      for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3]) continue;
        const x = i / 4 % width, y = Math.floor(i / 4 / width);
        if (flame(x, y, data[i], data[i + 1], data[i + 2])) continue;
        rows[y][0] = Math.min(rows[y][0], x); rows[y][1] = Math.max(rows[y][1], x);
      }
    }
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const x = i / 4 % width, y = Math.floor(i / 4 / width);
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (lit) {
        if (bakeLit && inRect(glass, x, y)) {
          data[i] = 255; data[i + 1] = y === glass[1] ? 186 : 222; data[i + 2] = y === glass[1] ? 92 : 151;
        }
        continue;
      }
      if (flame?.(x, y, r, g, b)) {
        const [l, r2] = rows[y];
        if (x > l && x < r2) { data[i] = 38; data[i + 1] = 28; data[i + 2] = 28; data[i + 3] = 255; }
        else data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
      } else if (inRect(glass, x, y)) {
        const shade = Math.round((r * .2126 + g * .7152 + b * .0722) * .28);
        data[i] = shade; data[i + 1] = shade + 3; data[i + 2] = shade + 5;
      }
    }
    return data;
  }
  function bake(scene, name) {
    const spec = LAMP_SPECS[name];
    if (!spec) return;
    const sourceKey = 'street_decor_' + name, source = scene.textures.get(sourceKey).getSourceImage();
    for (const lit of spec.bakeLit ? [false, true] : [false]) {
      const canvas = document.createElement('canvas');
      canvas.width = source.width; canvas.height = source.height;
      const ctx = canvas.getContext('2d'); ctx.drawImage(source, 0, 0);
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      statePixels(image.data, canvas.width, name, lit); ctx.putImageData(image, 0, 0);
      const textureKey = sourceKey + (lit ? '' : '_unlit');
      if (scene.textures.exists(textureKey)) scene.textures.remove(textureKey);
      scene.textures.addSpriteSheet(textureKey, canvas, { frameWidth: canvas.width, frameHeight: canvas.height });
    }
  }
  return { LAMP_SPECS, ART, VARIANTS, forVariant, art, key, scale, after, statePixels, bake };
})();
if (typeof window !== 'undefined') window.StreetLights = StreetLights;
