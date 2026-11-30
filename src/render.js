// Per-frame draw pipeline — extracted from app.js. Owns the cell-grid paint
// (terrain, tilled overlay, pier planks, reach silhouette, treasure X marks)
// and the dynamic sprite-pool dance for chests / planted / wild plants /
// creatures / labels / attack footprints.
//
// The scene keeps one-line forwarders (drawCells / drawObjects / renderPool /
// worldMetersToScreen / screenToWorldMeters) for existing call sites.
//
// Depends on:
//   app.js       — MapScene fields used per-frame (read unless noted):
//                    Graphics:   cellGfx, tierGfx
//                    Containers: padContainer, trapContainer,
//                                worldContainer (aliased as objectsContainer /
//                                plantedContainer / creaturesContainer — one
//                                shared, depth-sorted layer)
//                    Pools:      cobblePool, noisePool, padPool, trapPool,
//                                letterPool, objectPool, padPool,
//                                plantedPool, creaturePool, chestLabelPool
//                                (chestLabelPool may be pushed to)
//                    View:       viewCenterX/Y, viewLeft, viewTop, viewSize
//                    World:      startWorldM, playerM, cellM, tileEdgeM,
//                                cellsPerTile + cellsForRow (via coords.js —
//                                a tile's grid is its row's), feetOffsetM,
//                                originPx, mPerPx
//                    State:      tilledSet, placedRockSet, brokenRockSet,
//                                save (.foundTreasures, .planted, .picked,
//                                .caught, .opened, .sprungTraps, .tilled —
//                                and .tilled is written-back when self-healing
//                                orphaned tilled cells)
//                    Helpers:    playerToWorldCell, neighborNonRoadColor,
//                                absCellCenterMeters
//                    Phaser:     this.add, this.textures
//   worldgen.js  — WorldGen.tileCache, WorldGen.Z
//   textures.js  — BIOME_TEX, TILLED_VARIANTS, PAD_SHAPES
//   items.js     — CROP_SPRITE, CROP_ROW, CROPS_SHEET_COLS,
//                  SPRING_CROPS_COLS, MAX_GROWTH_STAGE
//   crops.js     — Crops.forEachInBox (saved crop viewport query)
//   loot.js      — POI_CLASS_FALLBACK,
//                  padShapeKeyForPoi, chestTier, rusticifyName
//   save.js      — persistSave (used by drawCells self-heal path)
//   app.js consts — VIEW_CELLS, CELL_PX, COLORS, isTillable
//
// Exports as globals:
//   Render.drawCells(scene)
//   Render.drawObjects(scene)
//   Render.renderPool(scene, pool, container, list, configure)
//   worldMetersToScreen(scene, wmx, wmy) → { x, y }
//   screenToWorldMeters(scene, sx, sy)   → { x, y }

const Render = {};

// Picked fruit remains choppable scenery until the plant itself is cleared.
Render.wildplantView = function (plant, sets) {
  if (sets.chopped?.has(plant.id) || sets.burned?.has(plant.id) || sets.burnedGround?.(plant)) return null;
  if (!plant.tide && sets.picked.has(plant.id)) return wildplantRemnant(plant, sets);
  return isSpent(plant, sets) ? null : plant;
};


// Shared, short-lived melee art. The event is authored by the damage lane;
// drawing never changes attack cadence or reach.
Render.MELEE_LOOKS = {
  sword: { ms: 260, sweep: Math.PI * 0.75 },
  dagger: { ms: 180 },
  lance: { ms: 300 },
};
Render.meleePose = function (sw, now, weapon = 'sword', reachPx = Combat.meleeReachM(CELL_PX, weapon)) {
  // Bare hands and every creature share the mercenary's single sweep.
  const look = Render.MELEE_LOOKS[weapon] || Render.MELEE_LOOKS.sword;
  const t = (now - sw.startT) / look.ms;
  if (t < 0 || t >= 1) return null;
  const base = Math.atan2(sw.dir.y, sw.dir.x);
  const advance = Math.sin(Math.PI * t);
  const angle = base + (look.sweep ? look.sweep * (t - 0.5) : 0);
  const radius = reachPx * (look.sweep ? 1 : 0.35 + 0.65 * advance);
  return { t, angle, radius, tail: angle - (look.sweep || 0) * Math.min(t, 0.3),
    alpha: Math.min(1, (1 - t) / 0.3), weapon, look, reachPx };
};
Render.meleeWeaponPose = function (pose) {
  // Keep the actual 16px icon compact. Its tip meets the reach boundary at
  // full extension; the grip slides forward instead of stretching the art.
  const grip = pose.weapon === 'lance' ? 0.25 : 0.3;
  const scale = Math.min(pose.weapon === 'lance' ? 0.9 : 0.8,
    pose.reachPx / (16 * Math.SQRT2));
  const tipLength = (1 - grip) * 16 * Math.SQRT2 * scale;
  return { grip, scale, handRadius: Math.max(0, pose.radius - tipLength) };
};
Render.drawMelee = function (g, pose, x, y, color = 0xe8ecf0) {
  if (!pose) return;
  const { angle, radius, alpha, look } = pose;
  g.lineStyle(2, color, alpha * 0.8);
  g.beginPath();
  if (look.sweep) {
    g.arc(x, y, radius, pose.tail, angle, false);
  } else {
    const ux = Math.cos(angle), uy = Math.sin(angle);
    g.moveTo(x + ux * radius * 0.35, y + uy * radius * 0.35);
    g.lineTo(x + ux * radius, y + uy * radius);
  }
  g.strokePath();
};
// Work happens at the target cell, with a brief recovery between strokes.
Render.WORK_WHEEL = { radius: 7, alpha: 0.5 };
Render.WORK_LOOKS = {
  axe: { ms: 360, beatMs: 700, impact: { kind: 'tree', atMs: 180, ms: 360 } }, hoe: { ms: 360, beatMs: 700 },
  pickaxe: { ms: 360, beatMs: 700, impact: { kind: 'mineralrock', atMs: 180, ms: 300 } }, net: { ms: 440, beatMs: 850 },
  fishing_rod: { ms: 1100, beatMs: 1400 },
};
Render.workToolPose = function (slot, elapsed) {
  const look = Render.WORK_LOOKS[slot];
  if (!look || elapsed < 0) return null;
  const t = (elapsed % look.beatMs) / look.ms;
  if (t >= 1) return null;
  if (slot === 'fishing_rod') {
    const cast = Math.min(1, t / 0.25);
    const reel = Math.max(0, (t - 0.8) / 0.2);
    return { rotation: -0.9 + 1.1 * (1 - (1 - cast) ** 3) - reel * 0.55
        + (t > 0.25 && t < 0.8 ? Math.sin(t * Math.PI * 6) * 0.04 : 0),
      alpha: Math.min(1, (1 - t) / 0.15), scale: 0.9,
      x: -10, y: 3, gripX: 0.25, gripY: 0.75,
      ripple: t > 0.25 && t < 0.8 ? ((t - 0.25) / 0.55) : null };
  }
  const strike = 1 - (1 - t) ** 3;
  return { rotation: -0.9 + 1.7 * strike, alpha: Math.min(1, (1 - t) / 0.2),
    scale: 0.9, x: -10, y: 3, gripX: 0.25, gripY: 0.75 };
};
// Recoil shares the tool's clock and only touches the object being worked.
Render.workImpactPose = function (wp, object, now) {
  if (!wp || wp.combat || now < wp.startT || now - wp.startT >= wp.durationMs) return null;
  const look = Render.WORK_LOOKS[wp.toolSlot], impact = look?.impact;
  // The axe's impact lands on a tree OR a logged bush (a timber wildplant
  // under the same wheel): the bush sways like the tree, about its foot.
  if (!impact || !object) return null;
  const kindOk = object.kind === impact.kind || (impact.kind === 'tree' && object.kind === 'wildplant');
  if (!kindOk || object.x !== wp.worldX || object.y !== wp.worldY) return null;
  const age = ((now - wp.startT) % look.beatMs) - impact.atMs;
  if (age < 0 || age >= impact.ms) return null;
  const t = age / impact.ms, fade = (1 - t) ** 2;
  return (object.kind === 'tree' || object.kind === 'wildplant')
    ? { rotation: Math.sin(t * Math.PI * 2) * 0.07 * fade, x: 0, y: 0 }
    : { rotation: 0, x: Math.sin(t * Math.PI * 6) * 2 * fade,
        y: -Math.abs(Math.sin(t * Math.PI * 6)) * 0.6 * fade };
};
Render.applyWorkImpact = function (sprite, pose, pivotX, pivotY) {
  if (!pose) return;
  // Rotate about the trimmed trunk base, leaving its world seat and depth fixed.
  const dx = sprite.x - pivotX, dy = sprite.y - pivotY;
  const cos = Math.cos(pose.rotation), sin = Math.sin(pose.rotation);
  sprite.setPosition(pivotX + dx * cos - dy * sin + pose.x,
    pivotY + dx * sin + dy * cos + pose.y).setRotation(pose.rotation);
};
Render.drawWorkWheel = function (g, cx, cy, progress) {
  const p = Math.max(0, Math.min(1, progress));
  const start = -Math.PI / 2, end = start + Math.PI * 2 * p;
  // Adjacent sectors avoid making the filled portion more opaque by stacking.
  const sector = (a, b, color) => {
    if (b <= a) return;
    g.fillStyle(color, Render.WORK_WHEEL.alpha);
    g.beginPath(); g.moveTo(cx, cy);
    g.arc(cx, cy, Render.WORK_WHEEL.radius, a, b, false);
    g.closePath(); g.fillPath();
  };
  sector(end, start + Math.PI * 2, 0x27332f);
  sector(start, end, 0xffffff);
};

Render.enemyMeleeColor = function (c) {
  const colors = { fire_elemental: 0xff863f, ice_elemental: 0x8de5ff,
    ghost: 0xb3a0ff, slime: 0x90d970, treant: 0xb4d77a };
  return c.shiny ? 0xffd36a : colors[SpriteLayout.baseKind(c.kind)] || 0xe8ecf0;
};

// Ground decals always precede props and actors. Within each lane, ground
// anchors determine occlusion; architectural pieces may also mark a background
// pass for wall bodies beneath crowns. Rank only breaks exact ties, so stepping
// within one cell can still pass behind a tree.
//   A SEGMENTED CHAIN (the serpent: `chain` is its fight key, `link` a piece's
// place behind the head, -1 for the head) overlaps HEAD-MOST ON TOP: the head
// over the first coil, each coil over the one behind it, the tail beneath
// all — whichever way it is heading. Every piece still takes its own ground
// slot against the world, so a run of pieces is reordered only where nothing
// else (a prop, the player, another creature) sits between them in ground
// order: a serpent wound round a tree is still cut by the trunk.
Render.sortWorldDepth = function (pieces) {
  pieces.sort((a, b) => Number(!!b.background || b.layer === WorldLayers.GROUND_DECAL) - Number(!!a.background || a.layer === WorldLayers.GROUND_DECAL)
    || (a.groundY - b.groundY) || ((a.rank || 0) - (b.rank || 0)));
  for (let i = 0; i < pieces.length;) {
    const chain = pieces[i].chain;
    let j = i + 1;
    if (chain != null) while (j < pieces.length && pieces[j].chain === chain) j++;
    if (j - i > 1) {
      const run = pieces.slice(i, j).sort((a, b) => b.link - a.link);
      for (let k = i; k < j; k++) pieces[k] = run[k - i];
    }
    i = j;
  }
  let changed = false;
  pieces.forEach((piece, depth) => {
    // Frame items are fresh wrappers. Stamp their target depth, but do not
    // call that a display-list change; the pooled sprite comparison below in
    // drawObjects decides whether the real child moved.
    if (piece.it) piece.it._z = depth;
    if (piece.sprite && (piece.sprite._worldDepthOrder !== depth || piece.sprite.depth !== depth)) {
      if (piece.sprite.depth !== depth) piece.sprite.setDepth(depth);
      // Unlike Phaser's default depth (0), this marker is absent on a newly
      // added child. It catches a one-for-one external pool swap even when the
      // container length and the replacement's target depth are both unchanged.
      piece.sprite._worldDepthOrder = depth;
      changed = true;
    }
  });
  return changed;
};

// Restoration clears the skulls from every tower and keeps the player's
// existing single banner at the footprint's designated flag post.
Render.castleFlagTexture = function (scene, tower) {
  const room = scene.activeInterior?.();
  if (room?.kind === 'castle' && room.buildingKey === tower.castle) return null;
  const claimed = scene.isCastleClaimed ? scene.isCastleClaimed(tower)
    : scene.isClaimedKey ? scene.isClaimedKey(tower.castle) : null;
  if (claimed === null) return null;
  return claimed ? (tower.flagPost ? 'castle_flag' : null)
    : `castle_skull_flag_${CastleStyles.get(tower.castle).id}`;
};
Render.towerCrownHeight = function (textures, castle) {
  const frame = textures.getFrame('tower', CastleStyles.get(castle).towerFrame);
  return (frame?.height || CastleStyles.TOWER_HEIGHT) - (frame?.castleCrownY || 0);
};
// Castle artwork comes only from generated architecture. Gameplay tower
// records remain available to targeting, ownership and interaction.
Render.fdrCastleLayout = function (scene, object) {
  if (!scene || (scene.depth ?? 0) !== 0 || object.kind !== 'tower') return null;
  return scene._fdrCastleLayouts?.get(object.castle) || null;
};
Render.castleFlagItems = function (scene, items, project) {
  const occupied = new Map(), flags = [];
  // Reserve the player's designated banner first when there are fewer model
  // towers than gameplay turret cells. Never move or remove those data cells.
  const candidates = items.filter(({ o }) => Render.castleFlagTexture(scene, o))
    .sort((a, b) => Number(!!b.o.flagPost) - Number(!!a.o.flagPost));
  for (const item of candidates) {
    const castle = Render.fdrCastleLayout(scene, item.o);
    if (!castle || castle.interior) continue;
    const group = scene._wallPerspective?.[castle.source || 'castles'];
    if (!group) continue;
    const used = occupied.get(castle) || new Set();
    occupied.set(castle, used);
    const original = project(item.dx, item.dy);
    let tower = null, distance = Infinity;
    for (const candidate of castle.layout.towers) {
      if (used.has(candidate)) continue;
      const d = (candidate.x + group.x - original.x) ** 2 + (candidate.y + group.y - original.y) ** 2;
      if (d < distance) { distance = d; tower = candidate; }
    }
    if (!tower) continue;
    used.add(tower);
    flags.push({ ...item, _castleFlagSeat: {
      x: tower.x + group.x, y: tower.y + group.y,
      height: (tower.crownHeight ?? tower.height + 4) * (globalThis.BuildingLowPoly?.LOOK?.heightScale ?? 1),
    } });
  }
  return flags;
};

Render.objectGroundOffsetPx = function (appearance, textures) {
  if (appearance?.groundGeometry) return appearance.dyPx;
  if (!appearance?.visible) return 0;
  if (appearance.foot) return appearance.foot.footFromCentre;
  if (appearance.spec?.groundAtOrigin) return appearance.dyPx;
  const frame = textures?.getFrame?.(appearance.texKey, appearance.frameVal);
  // Unseated buildings use their rendered base; their centroid is not their
  // ground line. Short props retain their actual art placement as well.
  return appearance.dyPx + (1 - appearance.origin[1]) * (frame?.height || CELL_PX)
    * appearance.scl * appearance.scaleYMul;
};

// Cell-seated art pins its drawn contact point at the cell centre as the map
// turns. The visible bottom remains screen-down for depth and contact shadows.
// Buildings retain their footprint pivot.
Render.objectGroundAnchor = function (appearance, textures, point) {
  if (appearance?.foot) return { x: Math.round(point.x), y: Math.round(point.y),
    footDy: appearance.foot.footFromCentre };
  return { x: Math.round(point.x) + (appearance?.dxPx || 0),
    y: Math.round(point.y) + Render.objectGroundOffsetPx(appearance, textures) };
};

// Shop rank is assigned at restoration (a shop's line tier, a smithy's own,
// a trader's — Shops.shopTier); stock can fall back to another tier.
// A shop's tier comes through scene.shopLine (an NPC stall carries its
// own line); a smithy's and a trader's straight off the ledger.
Render.shopTierBadge = (scene, house, role) => {
  const tier = role === 'shop' ? scene.shopLine(house).tier : Shops.shopTier(scene.save, house, role);
  if (tier == null) return null;
  const t = Math.min(7, Math.max(1, tier));
  const color = TIER_BADGE_TINT[t] ?? TIER_BY_NUM[t].color;
  const r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
  return {
    text: TIER_BADGE_NAMES[t].toUpperCase(),
    backgroundColor: '#' + color.toString(16).padStart(6, '0'),
    color: (0.299 * r + 0.587 * g + 0.114 * b) > 140 ? '#1a1612' : '#fff4e0',
  };
};
// Shop signs identify the line, not the randomly selected stock item.
// Category glyphs are the inventory tabs' 9×9 pixel art, drawn in the plate's ink.
Render.SHOP_SIGN_ICONS = Object.freeze({
  seed: { tab: 'seeds' },
  supply: { tab: 'supplies' },
  potion: { tab: 'magic' },
  relic: { tab: 'relics' },
  pet: { tab: 'pets' },
  // No inventory tab for books: the board's own bitmap in the same family.
  book: { px: [
    '.#######.',
    '##.....##',
    '##.###.##',
    '##.....##',
    '##.###.##',
    '##.....##',
    '#########',
    '#.......#',
    '.#######.'] },
});
Render.shopSignTheme = (scene, house, role) => {
  if (house.kind !== 'house' || role !== 'shop') return null;
  const theme = scene.shopLine(house).theme;
  return Render.SHOP_SIGN_ICONS[theme] ? theme : null;
};
// ONE sign for a ranked or themed building: a board of dark tier-coloured
// material with a thin light rim, mounted on the middle of the roof.
// The board carries only a symbol (owner, Oct 2026): a shop's line glyph or
// its role's (Render.ROLE_SIGN_ICONS), an inventory tab's 9×9 bitmap, in a pale tint of the tier, embossed with a 1px shadow
// below in a deep shade of the tier. A role with no symbol (the trader)
// letters its name instead, in capitals with a word to a line.
// The tier shows only as the board's colour. An unranked themed shop
// (Pet / Book Shop) wears dark signboard wood. All canvas, so the fog of war covers
// it with the other labels.
const SHOP_PLATE = Object.freeze({
  // Game px per glyph cell. Not whole: the board was cut 10% twice from the
  // 2px grid (owner, Oct 2026), so cell edges snap to device pixels instead.
  cell: 1.55,
  padX: 3,          // board edge to contents, sideways (rim included)
  padY: 1,          // board edge to a name, top and bottom (the rim)
  padGlyph: 2,      // board edge to a symbol, rim included (+1 below for its shadow)
  gap: 3,           // glyph to name
  lineSpacing: -2,  // between the name's lines
  roof: 0.2,        // board centre above the house sprite's centre, × its height
});
Render.SHOP_PLATE = SHOP_PLATE;
// The roof callouts: a house's quest bubble is white; a trader's barter
// bubble is dark wood with a gold rim and a gold arrow, so the two never read
// as the same thing.
const QUEST_BUBBLE = Object.freeze({
  fill: '#fff', border: '1px solid rgba(0,0,0,0.18)', tail: '#fff', tailEdge: 'rgba(0,0,0,0.18)',
});
const TRADER_BUBBLE = Object.freeze({
  fill: '#3b2a1a', border: '1px solid #d9a441', tail: '#d9a441', tailEdge: 'rgba(0,0,0,0.45)', ink: '#f0c560',
});
Render.QUEST_BUBBLE = QUEST_BUBBLE;
Render.TRADER_BUBBLE = TRADER_BUBBLE;
// "gives →": a 7×7 one-bit right arrow, drawn like the tab glyphs.
const TRADE_ARROW_PX = [
  '...#...',
  '...##..',
  '######.',
  '#######',
  '######.',
  '...##..',
  '...#...'];
Render.tradeArrowHTML = (size, color) => {
  const n = TRADE_ARROW_PX.length;
  let d = '';
  TRADE_ARROW_PX.forEach((row, y) => row.replace(/#+/g, (run, x) => { d += `M${x} ${y}h${run.length}v1h-${run.length}z`; return run; }));
  const px = Math.max(n, Math.floor(size / n) * n);
  return `<svg width="${px}" height="${px}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" `
    + `style="display:block" aria-hidden="true"><path fill="${color}" d="${d}"/></svg>`;
};
const _shade = (c, k) => '#' + [16, 8, 0]
  .map((sh) => Math.min(255, Math.round(((c >> sh) & 255) * k)).toString(16).padStart(2, '0')).join('');
Render.shopSignLook = (badge) => {
  const c = badge ? parseInt(badge.backgroundColor.slice(1), 16) : 0xa8784a;   // signboard wood
  return {
    background: _shade(c, 0.55),          // the material: the tier colour, darkened
    shadow: _shade(c, 0.3),               // the emboss shadow
    rim: cssOf(mixHex(c, 0xffffff, 0.3)),    // the thin light edge
    ink: cssOf(mixHex(c, 0xffffff, 0.45)),   // the letters: the tier colour, lightened
  };
};
// A non-shop role's symbol: its inventory tab, and `dy` game px to nudge
// the board down where that role's roof sits lower (the smithy's art).
Render.ROLE_SIGN_ICONS = Object.freeze({
  blacksmith: { tab: 'armour', dy: 3 },
  workshop: { px: ['.######..', '.######..', '...##....', '...##....', '...##....', '...##....', '...##....', '...##....', '.........'], dy: 3 },
});
Render.shopSignGlyph = (theme, role) => {
  const icon = Render.SHOP_SIGN_ICONS[theme] || Render.ROLE_SIGN_ICONS[role];
  return icon ? (icon.px || INV_CAT_BY_KEY[icon.tab]?.px || null) : null;
};
// One board: drop shadow, a 1px light rim with clipped corners, the face.
function _drawSignBoard(gfx, look, x0, y0, w, h, alpha) {
  gfx.fillStyle(0x000000, 0.45 * alpha).fillRect(x0 + 1, y0 + h, w - 2, 1);
  gfx.fillStyle(parseHex(look.rim), alpha).fillRect(x0 + 1, y0, w - 2, h).fillRect(x0, y0 + 1, w, h - 2);
  gfx.fillStyle(parseHex(look.background), alpha).fillRect(x0 + 1, y0 + 1, w - 2, h - 2);
}
// Light letters raised off the board: a 1px shadow straight down.
function _embossText(tx, look, alpha) {
  setColorOnce(tx, look.ink);
  setShadowOnce(tx, look.shadow, 0, 1, look.shadow, 0, false, true);
  tx.setAlpha(alpha);
}
// Lay out and draw one sign. `item.glyph` is its symbol's bitmap, or else
// `item.name` its lettering (a Text slot, origin [0.5, 0]). `at` is the
// board's centre in game px (the roof's middle), kept inside the canvas
// width `canvasW`. Returns the board's box.
Render.drawShopPlate = (gfx, item, at, playerBox, canvasW) => {
  const { cell, padX, padY, padGlyph } = SHOP_PLATE;
  const look = Render.shopSignLook(item.badge);
  const glyph = item.glyph || null, name = glyph ? null : item.name;
  const glyphPx = glyph ? Math.round(glyph.length * cell) : 0;
  const w = glyph ? 2 * padGlyph + glyphPx : 2 * padX + name.width;
  const h = glyph ? 2 * padGlyph + 1 + glyphPx : 2 * padY + name.height;
  const x0 = Math.round(clampTextX(at.x, w, canvasW) - w / 2);
  const y0 = Math.round(at.y - h / 2);
  const hit = playerBox && x0 < playerBox.x1 && x0 + w > playerBox.x0
    && y0 < playerBox.y1 && y0 + h > playerBox.y0;
  const alpha = hit ? LABEL_OVER_PLAYER_ALPHA : 1;
  _drawSignBoard(gfx, look, x0, y0, w, h, alpha);
  if (glyph) {
    const gx = x0 + padGlyph, gy = y0 + padGlyph;
    // Cell edges on the device pixel grid, so every cell is solid.
    const rs = (typeof RENDER_SCALE === 'number') ? RENDER_SCALE : 1;
    const at = (i) => Math.round(i * cell * rs) / rs;
    for (const [ink, dy] of [[look.shadow, 1], [look.ink, 0]]) {
      gfx.fillStyle(parseHex(ink), alpha);
      glyph.forEach((row, y) => row.replace(/#+/g, (run, x) => {
        gfx.fillRect(gx + at(x), gy + at(y) + dy, at(x + run.length) - at(x), at(y + 1) - at(y));
        return run;
      }));
    }
  } else {
    name.setPosition(Math.round(x0 + w / 2), y0 + padY);
    _embossText(name, look, alpha);
  }
  return { x: x0, y: y0, w, h };
};
const COIN_DROP_PX = 9;
Render.COIN_DROP_PX = COIN_DROP_PX;
// Low-detail ground sprites show the amount waiting on the map. Each width is
// its PNG's native size (tools/gen_coin_piles.py draws them), drawn still so
// nothing resamples the rims; 20px is the ceiling (owner, Sep 2026: smaller).
Render.COIN_PILES = [
  { min: 1, texture: 'coin_drop', width: COIN_DROP_PX },
  { min: 2, texture: 'coin_pile_2', width: 12 },
  { min: 3, texture: 'coin_pile_3', width: 13 },
  { min: 4, texture: 'coin_pile_4', width: 14 },
  { min: 5, texture: 'coin_pile_5', width: 14 },
  { min: 6, texture: 'coin_pile_6_10', width: 15 },
  { min: 11, texture: 'coin_pile_11_25', width: 17 },
  { min: 26, texture: 'coin_pile_26_50', width: 18 },
  { min: 51, texture: 'coin_pile_51', width: 20 },
];
Render.coinPile = (coin) => {
  const amount = coinAmount(coin);
  return Render.COIN_PILES.findLast(row => amount >= row.min);
};

// Fallback fill for cells whose terrain type has no COLORS entry (and for the
// diagonal-neighbour colour painted into rounded corners). Matches the grass
// tone so an unmapped type reads as a green field rather than a black gap.
const GRASS_FALLBACK_COLOR = 0x7b8d4e;   // matches the approved COLORS[0] grass
// Underground palettes travel through the same ground accent lane as surface
// zones: fills, rounded seams and border comparisons all see one colour.
// Cave grit remains an alpha overlay, preserving its existing baked textures.
// The sky floor (WorldGen.SKY_DEPTH) uses the same lane: white grove floor
// over pale open air, with no biome texture (see the texture pass).
Render.UNDERGROUND_GROUND = { goblin_city: 0x77725b, underdark: 0x69626c,
  haunted_city: 0x666979, lava: 0x6c5149, dragon: 0x706052, dragon_roost: 0x67554f, grove: 0x486653, dwarven_city: 0x8b7760,
  sky_floor: 0xf7f7f1, sky_air: 0xb9dcf2 };
Render.undergroundGroundColor = (entry, ix, iy, type) => {
  if (entry?.undergroundBiome === 'sky') {
    return type === WorldGen.T.CAVE_FLOOR ? Render.UNDERGROUND_GROUND.sky_floor
      : type === WorldGen.T.CAVE_WALL ? Render.UNDERGROUND_GROUND.sky_air : null;
  }
  if (type !== WorldGen.T.CAVE_FLOOR || !entry) return null;
  const biomeColor = Render.UNDERGROUND_GROUND[entry.undergroundBiome];
  if (biomeColor != null) return biomeColor;
  if (entry.undergroundBiome !== 'deep_stone') return null;
  const area = entry.undergroundAreas?.[iy * entry.cellsPerEdge + ix];
  return area === 1 ? Render.UNDERGROUND_GROUND.grove
    : area === 2 ? Render.UNDERGROUND_GROUND.dwarven_city : null;
};

// Pseudo-3D extrusion: a building footprint is the "top surface", and its
// south-facing edge gets a darker wall projected downward onto the row below.
// House faces stay close to their footprint colour, with a shallow shadow
// that keeps the foundation readable as the same brick material. Houses get a 7px
// wall; civic slabs (LARGE) keep a thicker 11px one to read at their bigger
// footprint scale.
//
// Module scope, and exported on Render, because the TILED pass below is not
// the only thing that draws this wall: building_overlay.js extrudes the source
// POLYGON with the same colours at the same depths, and a wall that changed
// height when the footprint stopped being square would give the two modes
// different silhouettes for the same building.
const BUILDING_FACE_COLOR = { 9: 0x7e4138, 11: 0x625441, 12: 0x5a5e58 };
const BUILDING_FACE_PX = { 9: 7, 11: 7, 12: 11 };
// Building tiers, as a predicate; module scope because the base terrain fill needs it too.
const isBuildingType = (t) => t === 9 || t === 11 || t === 12;
Render.BUILDING_FACE_COLOR = BUILDING_FACE_COLOR;
Render.BUILDING_FACE_PX = BUILDING_FACE_PX;

// Short courses on tiled fronts echo the polygon painter. All marks are local
// to the face, so fractional camera motion cannot slide its masonry pattern.
Render.paintMasonryFace = function (g, x, y, width, height, face, cap, seam, courses = true) {
  g.fillStyle(face, 1); g.fillRect(x, y, width, height);
  g.fillStyle(seam, 0.35);
  for (let row = 3; courses && row < height; row += 3) {
    g.fillRect(x, y + row, width, 1);
    for (let col = (row % 6 ? 8 : 0); col < width; col += 16) {
      g.fillRect(x + col, y + row - 2, 1, 2);
    }
  }
  g.fillStyle(cap, 1); g.fillRect(x, y, width, 1);
  g.fillStyle(seam, 1); g.fillRect(x, y + height - 1, width, 1);
};

// Seat the rectangular footprint on the cap, then lift its roof by the tooth height.
Render.paintRampartTooth = function (g, x, baseY, width, depth, height, face, roof, shadow) {
  const roofY = baseY - height;
  g.fillStyle(face, 1); g.fillRect(x, roofY + depth, width, height);
  g.fillStyle(shadow, 1); g.fillRect(x + width - 1, roofY + depth, 1, height);
  g.fillStyle(roof, 1); g.fillRect(x, roofY, width, depth);
};

Render.hasShrineFooting = o => o.kind === 'grove_shrine' && o._shrineArt !== 'shipwreck';
// The dashed cell grid: a hairline black at 8%, 4 on / 4 off. Faint on
// purpose — it says "the world is on a lattice" without competing with
// anything drawn on it. Shared, because the grid is drawn in TWO places: the
// gridGfx pass below lays it over the ground, and building_overlay.js lays the
// same lattice over each polygon footprint (the tiled floors got it for free,
// sitting a layer under gridContainer; a polygon in a layer above it would
// otherwise wipe the grid out wherever a building stands).
const GRID_LINE = { width: 1, color: 0x000000, alpha: 0.08, dash: 4, gap: 4 };
Render.GRID_LINE = GRID_LINE;

// ── BAKED GRAPHICS ─────────────────────────────────────────────────────────
// A cached Graphics layer is NOT free between rebuilds: Phaser's WebGL
// renderer replays the whole command buffer every frame — every dash of the
// grid re-batched as a quad, every fillCircle re-run through earcut. The grid
// (~9 900 entries) and the biome borders (~7 200) were the two largest, still
// or walking, and batchFillPath was ~30% of all busy time (render-loop audit,
// finding 1). A BakedGfx takes the same calls — the subset those two layers
// use — and paints them into a CANVAS texture shown as ONE image, so a frame
// between rebuilds costs one quad. The fog layer's shape, pointed at them.
//
// The canvas covers the viewport plus BAKED_PAD_CELLS each side (the
// container's sub-cell scroll must never expose an edge) at up to
// BAKED_MAX_SCALE device pixels per game pixel, LINEAR-filtered, so a 1px
// grid line stays one game pixel wide under the camera's renderScale zoom
// rather than being NEAREST-magnified into a fat one. Callers draw as before
// and call flush() once the rebuild is done; flush uploads only if something
// was drawn.
const BAKED_PAD_CELLS = 2;
const BAKED_MAX_SCALE = 2;
// A VIEWPORT CANVAS LAYER: the view box padded `padPx` each side (so a
// sub-cell scroll never shows a bare edge) and a canvas texture `key` of
// that box's size — reused if the texture manager already holds it,
// resized if the view moved, created otherwise. `k` scales the backing
// store (a DPR-aware bake). The baked grid / borders / rim (BakedGfx) and
// the building footprints (building_overlay.js) open their layer here; the
// lightmap and the fog wash in app.js are the same shape.
Render.viewportCanvas = function viewportCanvas(scene, key, padPx, k = 1) {
  const x = scene.viewLeft - padPx, y = scene.viewTop - padPx, w = scene.viewSize + 2 * padPx;
  const cw = Math.ceil(w * k);
  let tex = scene.textures.exists(key) ? scene.textures.get(key) : null;
  if (!tex) tex = scene.textures.createCanvas(key, cw, cw);
  else if (tex.width !== cw || tex.height !== cw) tex.setSize(cw, cw);
  return { tex, x, y, w, cw };
};
class BakedGfx {
  constructor(scene, key, container) {
    this.scene = scene;
    this.key = key;
    this.tex = null;
    this.image = scene.add.image(0, 0, '__DEFAULT').setOrigin(0, 0);
    // No container: the image takes this layer's own place in the display
    // list (the atmosphere rim, which never scrolls).
    if (container) container.add(this.image);
    this._fill = rgbaOf(0, 1);   // util.js
    this._stroke = rgbaOf(0, 1);
    this._lw = 1;
    this._dirty = false;
  }
  // Size the canvas to the CURRENT viewport and scale (both can move on a
  // resize), and seat the image over it in game pixels.
  _fit() {
    const rs = (typeof RENDER_SCALE === 'number') ? RENDER_SCALE : 1;
    const k = Math.max(1, Math.min(BAKED_MAX_SCALE, rs));
    const { tex, x, y, w } = Render.viewportCanvas(this.scene, this.key, BAKED_PAD_CELLS * CELL_PX, k);
    if (!this.tex) {
      this.tex = tex;
      if (typeof Phaser !== 'undefined') this.tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
      this.image.setTexture(this.key);
    }
    this.image.setPosition(x, y).setDisplaySize(w, w);
    this.ctx = this.tex.context;
    this._k = k; this._x = x; this._y = y;
  }
  clear() {
    this._fit();
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.tex.width, this.tex.height);
    c.setTransform(this._k, 0, 0, this._k, -this._x * this._k, -this._y * this._k);
    this._dirty = true;
    return this;
  }
  fillStyle(color, alpha = 1) { this._fill = rgbaOf(color, alpha); return this; }
  lineStyle(width, color, alpha = 1) { this._lw = width; this._stroke = rgbaOf(color, alpha); return this; }
  fillRect(x, y, w, h) {
    this.ctx.fillStyle = this._fill;
    this.ctx.fillRect(x, y, w, h);
    this._dirty = true;
    return this;
  }
  fillCircle(x, y, r) {
    const c = this.ctx;
    c.fillStyle = this._fill;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
    this._dirty = true;
    return this;
  }
  // Phaser's strokeRect: the path's centreline, `width` wide.
  strokeRect(x, y, w, h) {
    const c = this.ctx;
    c.strokeStyle = this._stroke;
    c.lineWidth = this._lw;
    c.strokeRect(x, y, w, h);
    this._dirty = true;
    return this;
  }
  setMask(mask) { this.image.setMask(mask); return this; }
  // Phaser's lineBetween is a butt-ended quad `width` wide along the segment.
  lineBetween(x1, y1, x2, y2) {
    const c = this.ctx;
    c.strokeStyle = this._stroke;
    c.lineWidth = this._lw;
    c.lineCap = 'butt';
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
    this._dirty = true;
    return this;
  }
  flush() {
    if (!this._dirty || !this.tex) return;
    this.tex.refresh();
    this._dirty = false;
  }
}
Render.BakedGfx = BakedGfx;

// Bake terrain images between cell changes. Canvas's
// batchSprite expands every cell by half a pixel, so the bake uses that same
// renderer at device resolution, then blits without another sprite expansion.
// All cells retain their original order, including the half-pixel overlaps.
// Animated textures invalidate on their resolved frame. WebGL keeps its
// ordinary batching.
let terrainCacheSerial = 0;
class TerrainCache {
  constructor(scene) {
    this.scene = scene;
    this.key = `terrain_baked_${++terrainCacheSerial}`;
    this.image = scene.add.image(0, 0, '__DEFAULT').setOrigin(0, 0).setVisible(false);
    this.image.renderCanvas = (renderer, image, camera, parent) => this.renderCanvas(renderer, camera, parent);
    scene.noiseContainer.add(this.image);
    this.records = [];
    this.n = 0;
    this.enabled = typeof location === 'undefined'
      || new URLSearchParams(location.search).get('terraincache') !== 'off';
    scene.events?.once('shutdown', () => {
      if (this.image.scene) this.image.destroy();
      if (this.tex && scene.textures.exists(this.key)) scene.textures.remove(this.key);
      this.tex = null;
      this.records.length = 0;
    });
  }
  begin(x, y) {
    this.x = x; this.y = y;
    this.used = 0; this.bypass = false;
    this.minX = this.minY = Infinity;
    this.maxX = this.maxY = -Infinity;
  }
  offer(sprite) {
    if (!this.enabled || this.scene.sys.game.renderer.type !== Phaser.CANVAS
        || !sprite.visible) return;
    if (sprite.alpha !== 1 || sprite.rotation || sprite.flipX || sprite.flipY
        || sprite.isCropped || sprite.originX || sprite.originY) { this.bypass = true; return; }
    const frame = sprite.frame, source = frame?.source?.image;
    if (!source || frame.trimmed || frame.rotated) { this.bypass = true; return; }
    const x = sprite.x - this.x, y = sprite.y - this.y;
    const w = sprite.displayWidth, h = sprite.displayHeight;
    let r = this.records[this.used];
    if (!r) r = this.records[this.used] = {};
    if (r.sprite !== sprite || r.texture !== sprite.texture || r.frame !== frame || r.source !== source
        || r.cutX !== frame.cutX || r.cutY !== frame.cutY
        || r.cutW !== frame.cutWidth || r.cutH !== frame.cutHeight
        || r.tint !== sprite.tintTopLeft || r.resolution !== frame.source.resolution
        || r.filter !== frame.source.scaleMode
        || r.x !== x || r.y !== y || r.w !== w || r.h !== h) {
      Object.assign(r, { sprite, texture: sprite.texture, frame, source,
        cutX: frame.cutX, cutY: frame.cutY, cutW: frame.cutWidth, cutH: frame.cutHeight,
        tint: sprite.tintTopLeft, resolution: frame.source.resolution, filter: frame.source.scaleMode,
        x, y, w, h });
      this.dirty = true;
    }
    this.used++;
    this.minX = Math.min(this.minX, x); this.minY = Math.min(this.minY, y);
    this.maxX = Math.max(this.maxX, x + w); this.maxY = Math.max(this.maxY, y + h);
    sprite.setVisible(false);
  }
  flush() {
    // A partial bake could reorder overlapping cells. Fall back as a layer
    // if any future terrain sprite needs a transform this cache cannot track.
    if (this.bypass) {
      for (let i = 0; i < this.used; i++) this.records[i].sprite.setVisible(true);
      this.used = 0;
    }
    if (this.used !== this.n) this.dirty = true;
    this.n = this.used;
    if (!this.n) { this.image.setVisible(false); return; }
    this.image.setVisible(true);
  }
  renderCanvas(renderer, camera, parent) {
    const m = camera.matrix;
    // This scene uses a stationary, unrotated camera and an identity terrain
    // container. Keep Phaser's original draw path if either ever changes.
    if (m.b || m.c || m.a <= 0 || m.d <= 0 || camera.scrollX || camera.scrollY || camera.alpha !== 1
        || this.image.alpha !== 1
        || (parent && (parent.a !== 1 || parent.b || parent.c || parent.d !== 1 || parent.e || parent.f))) {
      for (let i = 0; i < this.n; i++) {
        const r = this.records[i], alpha = r.sprite.alpha;
        try {
          r.sprite.alpha *= this.image.alpha;
          renderer.batchSprite(r.sprite, r.frame, camera, parent);
        } finally { r.sprite.alpha = alpha; }
      }
      this.dirty = true;
      return;
    }
    const dx = this.x * m.a + m.e, dy = this.y * m.d + m.f;
    const phaseX = dx - Math.floor(dx), phaseY = dy - Math.floor(dy);
    const key = `${m.a},${m.d},${phaseX},${phaseY},${camera.alpha},${camera.roundPixels},${camera.renderRoundPixels}`;
    if (key !== this.paintKey) { this.paintKey = key; this.dirty = true; }
    const left = Math.floor(dx + this.minX * m.a) - 1;
    const top = Math.floor(dy + this.minY * m.d) - 1;
    const w = Math.ceil((this.maxX - this.minX + .5) * m.a) + 3;
    const h = Math.ceil((this.maxY - this.minY + .5) * m.d) + 3;
    if (!this.tex) {
      this.tex = this.scene.textures.createCanvas(this.key, w, h);
      this.dirty = true;
    } else if (this.tex.width !== w || this.tex.height !== h) {
      this.tex.setSize(w, h);
      this.dirty = true;
    }
    if (this.dirty) {
      const ctx = this.tex.context;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!this.paintCamera || Object.getPrototypeOf(this.paintCamera) !== camera) {
        this.paintCamera = Object.create(camera);
        this.paintCamera.matrix = new m.constructor();
      }
      const paint = this.paintCamera;
      paint.matrix.copyFrom(m);
      paint.matrix.e -= left; paint.matrix.f -= top;
      const previous = renderer.currentContext;
      try {
        renderer.currentContext = ctx;
        for (let i = 0; i < this.n; i++) {
          const r = this.records[i];
          renderer.batchSprite(r.sprite, r.frame, paint, parent);
        }
      } finally {
        renderer.currentContext = previous;
      }
      this.tex.refresh();
    }
    const ctx = renderer.currentContext;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.tex.canvas, left, top);
    ctx.restore();
    window.__boot?.count?.('terrain cache repainted', this.dirty ? 1 : 0);
    this.dirty = false;
  }
}
Render.TerrainCache = TerrainCache;

// Canvas pays one drawImage per sprite even when a still wildplant has not
// changed. Cache static wildplants by ground row so their data and taps stay
// live while each row retains its place in the world depth order.
let plantCanvasCacheSerial = 0;
class PlantCanvasBand {
  constructor(owner, key) {
    this.owner = owner; this.key = key; this.records = []; this.n = 0; this.used = 0;
    const scene = owner.scene;
    this.textureKey = `plant_row_baked_${++plantCanvasCacheSerial}`;
    this.image = scene.add.image(0, 0, '__DEFAULT').setOrigin(0, 0).setVisible(false);
    this.image.renderCanvas = (renderer, image, camera, parent) => this.renderCanvas(renderer, camera, parent);
    scene.worldContainer.add(this.image);
  }
  begin() { this.used = 0; this.depth = Infinity; }
  offer(sprite, item) {
    const sig = [sprite.texture?.key, sprite.frame?.name, sprite.x, sprite.y, sprite.originX, sprite.originY,
      sprite.scaleX, sprite.scaleY, sprite.alpha, sprite.tintTopLeft, sprite.flipX, sprite.flipY].join(',');
    let record = this.records[this.used];
    if (!record) record = this.records[this.used] = {};
    if (record.sprite !== sprite || record.sig !== sig) { record.sprite = sprite; record.sig = sig; this.dirty = true; }
    this.used++; this.depth = Math.min(this.depth, item._z ?? 0);
    sprite.setVisible(false);
  }
  end() {
    if (this.used !== this.n) this.dirty = true;
    this.n = this.used; this.image.setVisible(this.n > 0);
    return this.n > 0;
  }
  renderCanvas(renderer, camera, parent) {
    if (!this.n) return;
    camera.addToRenderList(this.image);
    const m = camera.matrix, p = parent || {};
    const matrixKey = [m.a,m.b,m.c,m.d,m.e,m.f,p.a,p.b,p.c,p.d,p.e,p.f,camera.alpha].join(',');
    if (matrixKey !== this.matrixKey) { this.matrixKey = matrixKey; this.dirty = true; }
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (let i = 0; i < this.n; i++) {
      const s = this.records[i].sprite, w = s.displayWidth, h = s.displayHeight;
      left = Math.min(left, s.x - s.originX * w); top = Math.min(top, s.y - s.originY * h);
      right = Math.max(right, s.x + (1 - s.originX) * w); bottom = Math.max(bottom, s.y + (1 - s.originY) * h);
    }
    const screen = (x, y) => ({ x: m.a*x + m.c*y + m.e, y: m.b*x + m.d*y + m.f });
    const corners = [screen(left,top),screen(right,top),screen(right,bottom),screen(left,bottom)];
    left = Math.floor(Math.min(...corners.map(q=>q.x))) - 2;
    top = Math.floor(Math.min(...corners.map(q=>q.y))) - 2;
    right = Math.ceil(Math.max(...corners.map(q=>q.x))) + 2;
    bottom = Math.ceil(Math.max(...corners.map(q=>q.y))) + 2;
    const width = Math.max(1, right-left), height = Math.max(1, bottom-top), scene = this.owner.scene;
    if (!this.tex) {
      this.tex = scene.textures.createCanvas(this.textureKey, width, height);
      this.image.setTexture(this.textureKey); this.dirty = true;
    } else if (this.tex.width !== width || this.tex.height !== height) {
      this.tex.setSize(width, height); this.dirty = true;
    }
    if (this.dirty) {
      const ctx = this.tex.context;
      ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,width,height);
      if (!this.paintCamera || Object.getPrototypeOf(this.paintCamera) !== camera) {
        this.paintCamera = Object.create(camera); this.paintCamera.matrix = new m.constructor();
      }
      const paint = this.paintCamera;
      paint.matrix.copyFrom(m); paint.matrix.e -= left; paint.matrix.f -= top;
      const previous = renderer.currentContext;
      try {
        renderer.currentContext = ctx;
        for (let i=0;i<this.n;i++) renderer.batchSprite(this.records[i].sprite, this.records[i].sprite.frame, paint, parent);
      } finally { renderer.currentContext = previous; }
      this.tex.refresh(); this.dirty = false;
    }
    const ctx = renderer.currentContext;
    ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over'; ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.tex.canvas,left,top); ctx.restore();
  }
  destroy() {
    if (this.image.scene) this.image.destroy();
    if (this.tex && this.owner.scene.textures.exists(this.textureKey)) this.owner.scene.textures.remove(this.textureKey);
  }
}
class PlantCanvasCache {
  constructor(scene) {
    this.scene = scene; this.bands = new Map(); this.enabled = typeof Phaser !== 'undefined'
      && scene.sys?.game?.renderer?.type === Phaser.CANVAS;
    scene.events?.once('shutdown', () => { for (const band of this.bands.values()) band.destroy(); this.bands.clear(); });
  }
  begin() { this.cached = 0; for (const band of this.bands.values()) band.begin(); }
  offer(sprite, item, cacheable) {
    if (!this.enabled || !cacheable) return false;
    const cell = worldMetersToAbsCell(this.scene,item.p.x,item.p.y);
    const key = `${Render.itemLayer(item)}:${cell.cellIY}`;
    let band = this.bands.get(key);
    if (!band) { band = new PlantCanvasBand(this,key); this.bands.set(key,band); }
    band.offer(sprite,item); this.cached++; return true;
  }
  flush() {
    const live = [];
    for (const [key, band] of this.bands) {
      if (band.end()) live.push(band);
      else { band.destroy(); this.bands.delete(key); }
    }
    window.__boot?.count?.('plant canvas cached', this.cached);
    window.__boot?.count?.('plant canvas bands', live.length);
    return live;
  }
}
Render.PlantCanvasCache = PlantCanvasCache;
// A bounded display-list pool, shared by base tiles and transparent terrain layers.
// Order is cell-by-cell so overlays never jump above a later neighbour.
Render.terrainSpriteAt = function(scene, index) {
  if (!scene.noisePool[index]) {
    const sprite = scene.add.image(0, 0, 'ra_terrain_source', 15).setOrigin(0, 0)
      .setDisplaySize(CELL_PX, CELL_PX).setVisible(false);
    scene.noiseContainer.add(sprite);
    scene.noisePool.push(sprite);
  }
  return scene.noisePool[index];
};

// Is the POLYGONAL building mode on? When it is, building cells paint as the
// GROUND around them here and every piece of tiled building art below is
// skipped — the footprints are drawn from their source rings by
// building_overlay.js instead. It is ON in the game (BuildingOverlay.enabled()
// defaults on). The tiled path below runs only where it is off: the sandbox
// world (sandbox.js install / tools/sandbox_capture.js turn it off, since its
// authored buildings are cells with no OSM rings) and headless code that never
// loads building_overlay.js. Generated civic blocks without source rings also
// keep their tiled art, selected per cell below. Resolved per pass, since the
// flag can change at runtime.
const polyBuildings = () =>
  typeof BuildingOverlay !== 'undefined' && BuildingOverlay.enabled();
// Electric light blue — the POI pad's tint. Punchier and more saturated than
// the plain --treasure-deep (#7fb0ff) accent, so the pad itself (the "main
// display" every POI sits on) reads as a live landmark rather than a grey
// concrete disc. Deliberately a step brighter than the rest of the blue-white
// treasure family (spec §UI COLOUR LANGUAGE) — this is the one surface that
// carries the "a place lives here" cue on its own, with no gem to help it
// (the POI's own light in the lightmap breathes beside it — see
// Lighting.KINDS.poi).
const POI_PAD_TINT = 0x33ccff;
// Minor/lowtier POIs (bus stops, ATMs, fuel, etc.) get the same pad shrunk
// down rather than skipped outright — still marked as a place, just a
// smaller one.
const POI_PAD_MINI_SCALE = 0.55;
// Terrain codes drawCells' road/path tests share. There are no cobble sprites:
// street restoration is metre-based (src/streets.js, drawn by road_overlay.js).
const T_PATH = 8;
const isRoadType = (t) => t === 7 || t === 13 || t === 14;

// What a street-name anchor prints and in which ink. The word is the
// street's official first word, then its variant's name: off the dressed
// tile's per-cell marks, or (a themed path inside a Nexus, whose marks the
// Nexus cleared) StreetVariants.streetNameAt, as a tap reads it. The ink is
// the surface's own (RoadOverlay.labelInk): MD/LG art, the variant's stone,
// a Nexus-suppressed minor road's, else plain. Cached on the anchor until
// the tile's marks change (none until it is dressed).
Render.roadLabelView = (entry, ix, iy, type, info) => {
  if (info._view && info._viewMarks === entry.streetMarks) return info._view;
  const i = iy * entry.cellsPerEdge + ix;
  const mark = entry.streetMarks ? entry.streetMarks[i] : 0;
  let row = mark ? StreetVariants.variantByCode(mark) : null;
  if (!row && type === T_PATH && entry.streetMarks) {
    const named = StreetVariants.streetNameAt(entry, ix, iy);
    if (named && StreetVariants.VARIANT_BY_ID[named.id] === named) row = named;
  }
  const suffix = row ? StreetVariants.labelName(row) : '';
  const ink = type === 14 ? 'surface:md' : type === 13 ? 'surface:lg'
    : row ? row.id : entry.streetIndex?.nexusCoverage?.[i] && type !== T_PATH ? 'suppressed' : 'plain';
  info._viewMarks = entry.streetMarks;
  return (info._view = { text: suffix ? `${info.text} ${suffix}` : info.text, ink });
};

// Raster road codes carry gameplay, not a second paved surface. Both the
// game and map review paint the surrounding ground under the source band.
Render.groundBaseColor = (type, fallback) =>
  typeof selectedGrassBaseColor === 'function' ? selectedGrassBaseColor(type, fallback) : fallback;

Render.roadBackdropType = (scene, type, cellIX, cellIY) =>
  isRoadType(type) || type === T_PATH
    ? (scene.neighborNonRoadType(cellIX, cellIY) ?? WorldGen.T.GRASS) : null;

// Both directions of the world⇄screen projection are defined against the CAMERA
// ANCHOR (coords.js viewAnchorWorldM), not the player: they are the same thing
// until a peek drag slides the camera off the body, and going through the
// anchor is what keeps a tap landing on the cell it was drawn over while it has.
// The anchor is spelled out here rather than taken from viewAnchorWorldM: these
// two run per object, per creature and per label EVERY frame, and the helper's
// return object would be a second allocation on each of them.
// The delta form (coords.js deltaMToScreen) is the owner; these two are the
// absolute-metres and the inverse spellings of the same projection.
function worldMetersToScreen(scene, wmx, wmy) {
  const a = viewAnchorWorldM(scene);
  return deltaMToScreen(scene, wmx - a.x, wmy - a.y);
}

function screenToWorldMeters(scene, sx, sy) {
  const a = viewAnchorWorldM(scene);
  a.x += (sx - scene.viewCenterX) / CELL_PX * scene.cellM;
  a.y += (sy - scene.viewCenterY) / CELL_PX * scene.cellM;
  return a;
}

// Hide every pooled sprite from startIdx onward.
function hidePoolFrom(pool, startIdx) {
  for (let i = startIdx; i < pool.length; i++) pool[i].setVisible(false);
}

// Pooled sprites remain in Phaser's update list even while invisible.
// Deactivate the unused tail, then release peak capacity after five seconds.
// Keep a small reserve for camera movement and spread destruction across steps.
// Manually managed pools still use hidePoolFrom and only restore visibility.
function retireSpritePoolFrom(pool, used) {
  const now = performance.now();
  for (let i = used; i < pool.length; i++) {
    const s = pool[i];
    s.setVisible(false);
    s.setActive?.(false);
    if (s._poolIdleSince == null) {
      s._poolIdleSince = now;
      Render.setShine(s, false);
    }
  }
  const keep = Math.max(32, used + 16);
  let destroyed = 0;
  while (pool.length > keep && destroyed < 32) {
    const s = pool[pool.length - 1];
    if (now - s._poolIdleSince < 5000) break;
    // Phaser destroy removes the object from its container and update list,
    // and releases its animation state and optional FX pipelines.
    s.destroy();
    pool.pop();
    destroyed++;
  }
}

// Pets share one neutral copy per species sheet. Keep alpha, dark eyes and
// the original shading; remove baked hue once, so an individual's saved tint
// reads clearly instead of multiplying two competing colours into mud.
Render.neutralPetPixels = function neutralPetPixels(data) {
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const light = Math.max(data[i], data[i + 1], data[i + 2]);
    data[i] = data[i + 1] = data[i + 2] = light;
  }
  return data;
};
// The hook runs every draw even when the stone's geometry is cached. The lit
// frame's glowing rune keeps the on/off state legible in daylight.
Render.setWaystoneMaterial = function setWaystoneMaterial(sprite, object, scene) {
  setTextureIfDifferent(sprite, 'waystone', window.Waystones?.isLit(object, scene.save) ? 1 : 0);
};
Render.petTexture = function petTexture(scene, kind, sheet, tint = 0xffffff) {
  const key = 'pet-neutral-' + sheet;
  if (scene.textures.exists(key)) return Render.canvasTint(scene, key, tint);
  if (!scene.textures.exists(sheet)) return sheet;
  const source = scene.textures.get(sheet)?.getSourceImage();
  const art = SpriteLayout.creatureArt(kind);
  if (!source || !art || typeof document === 'undefined') return sheet;
  const canvas = document.createElement('canvas');
  canvas.width = source.width; canvas.height = source.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  Render.neutralPetPixels(pixels.data);
  ctx.putImageData(pixels, 0, 0);
  scene.textures.addSpriteSheet(key, canvas, { frameWidth: art.fw, frameHeight: art.fh });
  return Render.canvasTint(scene, key, tint);
};
// Phaser's Canvas renderer ignores sprite tint. Bake each used tint of a
// texture once there, frames and all (a pet's palette, an elite's ring);
// WebGL keeps the shared neutral texture and its cheap vertex tint.
Render.canvasTint = function canvasTint(scene, neutral, tint) {
  if (typeof Phaser === 'undefined' || scene.sys?.game?.renderer?.type !== Phaser.CANVAS
      || !Number.isFinite(tint) || tint === 0xffffff) return neutral;
  const key = neutral + '-' + tint.toString(16);
  const src = scene.textures.get(neutral), source = src.getSourceImage();
  bakeCanvas(scene, key, source.width, source.height, (ctx, tex) => {
    ctx.drawImage(source, 0, 0);
    const pixels = ctx.getImageData(0, 0, source.width, source.height), data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.round(data[i] * ((tint >> 16) & 255) / 255);
      data[i + 1] = Math.round(data[i + 1] * ((tint >> 8) & 255) / 255);
      data[i + 2] = Math.round(data[i + 2] * (tint & 255) / 255);
    }
    ctx.putImageData(pixels, 0, 0);
    for (const name of src.getFrameNames()) {
      const f = src.get(name);
      tex.add(name, 0, f.cutX, f.cutY, f.cutWidth, f.cutHeight);
    }
  });
  return key;
};
// AN ELITE'S OWN COLOURS, VIVID: its sheet with the saturation and the
// brightness raised (ELITE_VIVID), baked once per sheet the first time an
// elite wearing it is drawn — every renderer, no FX needed.
const ELITE_VIVID = { saturate: 1.6, brightness: 1.12 };
function vividPixels(data) {
  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    for (let ch = 0; ch < 3; ch++) {
      const v = (gray + (data[i + ch] - gray) * ELITE_VIVID.saturate) * ELITE_VIVID.brightness;
      data[i + ch] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
}
Render.vividTexture = function vividTexture(scene, kind, sheet) {
  const key = 'elite-vivid-' + sheet;
  if (scene.textures.exists(key)) return key;
  if (!scene.textures.exists(sheet)) return sheet;
  const source = scene.textures.get(sheet)?.getSourceImage();
  const art = SpriteLayout.creatureArt(kind);
  if (!source || !art || typeof document === 'undefined') return sheet;
  const canvas = document.createElement('canvas');
  canvas.width = source.width; canvas.height = source.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  vividPixels(pixels.data);
  ctx.putImageData(pixels, 0, 0);
  scene.textures.addSpriteSheet(key, canvas, { frameWidth: art.fw, frameHeight: art.fh });
  return key;
};
Render.petFrame = function petFrame(scene, anim, fallback, now) {
  const cycle = anim && scene.anims?.get(anim);
  if (!cycle?.frames?.length) return fallback;
  return cycle.frames[Math.floor(now * cycle.frameRate / 1000) % cycle.frames.length].textureFrame;
};
Render.petDownPose = function petDownPose(s, down) {
  if (!down) return;
  const middleY = s.y - (s.originY - 0.5) * s.displayHeight;
  s.setOrigin(0.5, 0.5).setPosition(s.x, middleY).setRotation(Math.PI);
};

// Temporary flower effects sit above the health-bar line; the combat helpers
// own their expiry. This pool is separate from permanent released-pet hearts.
// The colours are the statuses' own rows (Combat.STATUS_LOOKS) — the ink the
// word popped when each landed.
Render.flowerStatusMarker = (creature, now) => {
  const sleeping = Combat.isSleeping(creature, now), charmed = Combat.isCharmed(creature, now);
  const L = Combat.STATUS_LOOKS;
  if (sleeping && charmed) return { text: '♥ Zzz', color: L.charm.color };
  if (sleeping) return { text: 'Zzz', color: L.sleep.color };
  if (charmed) return { text: '♥', color: L.charm.color };
  return null;
};
Render.drawFlowerStatusMarkers = (scene, creatures, project, now) => {
  const pool = scene._flowerStatusPool || (scene._flowerStatusPool = []);
  const marked = [];
  for (const it of creatures) {
    const status = Render.flowerStatusMarker(it.c, now);
    if (status) marked.push({ c: it.c, dx: it.dx, dy: it.dy, status });
  }
  Render.renderPool(scene, pool, scene.creaturesContainer, marked, (marker, { c, dx, dy, status }) => {
    const { x: sx, y: sy } = project(dx, dy);
    const aboveHead = SpriteLayout.creatureHealthBarTop(c.kind, SpriteLayout.creatureInstScale(c, now)) - 2;
    marker.setText(status.text).setPosition(Math.round(sx), Math.round(sy + aboveHead));
    setColorOnce(marker, status.color);
  }, labelFactory('status'));
};

// Swap a sprite's texture only when it differs — skips Phaser's redundant
// texture-rebind work on the common frame where the key is unchanged. Returns
// whether it swapped, so a caller can gate a same-frame side effect (e.g.
// (re)starting an animation) on the swap actually having happened.
function setTextureIfDifferent(s, key, frame) {
  if (s.texture.key === key && (frame === undefined || s.frame.name === frame)) return false;
  s.setTexture(key, frame);
  return true;
}

// Change-guarded inline style write for the pooled <body> overlays the sprite
// pass repositions every step (the wishlist callouts): a player standing
// still wrote the same transform / display / visibility strings to the DOM a
// step each, and a style write can invalidate style even at an equal value.
// The last value written is kept on the element and the write skipped when it
// stands. Everything that writes these properties on a pooled element goes
// through here, so the kept value is always the real one.
function setStyleOnce(el, prop, value) {
  const last = el._styleOnce || (el._styleOnce = {});
  if (last[prop] === value) return;
  last[prop] = value;
  el.style[prop] = value;
}
// Hide every roof sign (the delivery callouts). They are <body>
// overlays at fixed SCREEN positions, hidden only by drawObjects' sign pass:
// a frame that never reaches it (a swallowed loop error, the frame a floor
// changes) would leave one pinned over the view, riding along with the
// player. Through setStyleOnce, so the next pass can show them again.
Render.hideRoofSigns = function hideRoofSigns(scene) {
  for (const s of scene?._produceSignPool || []) if (s.el) setStyleOnce(s.el, 'display', 'none');
};

// Change-guarded Text style setters. Phaser guards setText / setFontSize /
// setStroke against no-op values, but setColor, setBackgroundColor, setShadow
// and setPadding are UNguarded: each call unconditionally re-measures, redraws
// the label's backing canvas and re-uploads it as a GPU texture. The label
// passes below run per visible label per frame, so on a dense block the
// unguarded setters were dozens of full text rasterizations + texture uploads
// every frame — a large slice of the walking jitter. These wrappers stamp the
// last-applied value on the (pooled, reused) Text object and only touch the
// real setter on change. `key` for the multi-arg setters is any string that
// uniquely encodes the full argument tuple at that call site.
function setColorOnce(tx, color) {
  if (tx._lastInk === color) return;
  tx._lastInk = color;
  tx.setColor(color);
}
function setShadowOnce(tx, key, x, y, color, blur, shadowStroke, shadowFill) {
  if (tx._lastShadow === key) return;
  tx._lastShadow = key;
  tx.setShadow(x, y, color, blur, shadowStroke, shadowFill);
}
function setLineSpacingOnce(tx, px) {
  if (tx._lastLineSpacing === px) return;
  tx._lastLineSpacing = px;
  tx.setLineSpacing(px);
}

function setPaddingOnce(tx, key, left, top) {
  if (tx._lastPad === key) return;
  tx._lastPad = key;
  tx.setPadding(left, top);
}

// One pooled display object per list item. A slot is made by `create(scene)`
// (a sprite unless a pool hands in its own factory — the label pools below
// make Text), reset to its IDENTITY, then handed to `configure(slot, item)`;
// the trailing slots the list did not use this frame are hidden.
//
// THE RESET is what closes a whole class of bugs: a pooled slot keeps
// whatever its last occupant left on it, so a bush's wiggle angle rode onto
// the next plant, an obscuring tree's half alpha onto a rock, a frozen foe's ice
// onto a cow — and each callback learned to clear one property at a time.
// Every slot now starts the frame upright, opaque, untinted, unflipped, at
// scale 1; a callback sets only what its item means.
function resetSlot(s) {
  s.setAlpha(1).setAngle(0).setScale(1).setFlipX(false);
  s.clearTint();
}
// One classification feeds pooling, compass orientation and depth sorting.
Render.itemLayer = function (item) {
  if (item._appearance) return item._appearance.layer;
  if (item.plate || item.h?.kind === 'gas' || (item.h?.type != null && item.h.type !== 'vent')) {
    return WorldLayers.GROUND_DECAL;
  }
  return WorldLayers.forObject(item.o || (item.p && { ...item.p, kind: 'wildplant' }));
};
Render.renderPool = function renderPool(scene, pool, container, list, configure, create, reuse) {
  let i = 0, membershipChanged = false;
  for (const item of list) {
    let s = pool[i];
    if (!s) {
      s = create ? create(scene) : scene.add.sprite(0, 0, 'idle', 0);
      container.add(s);
      pool.push(s);
      membershipChanged = true;
    }
    s._poolIdleSince = null;
    s.setActive?.(true);
    s.setVisible(true);
    // Support membership can change even when cached artwork is reusable.
    s._stepSupport = !!(item.o || item.p) && (scene._obstacleStep?.supports || [])
      .some(o => (o._stepSource || o) === (item.o || item.p));
    // A still camera can leave a generated prop on the same pool slot with
    // identical appearance and style. Its caller proves that case here, so the
    // slot avoids both identity reset and every redundant Phaser setter.
    if (!reuse?.(s, item)) {
      resetSlot(s);
      // A label or ornament keeps its screen-height offset from the same
      // ground point as its owner when the map turns.
      s._huAnchor = (container === scene.worldContainer || container === scene.labelContainer
        || container === scene.coinContainer || container === scene._sandboxLabels)
        && Number.isFinite(item.dx) && Number.isFinite(item.dy)
        ? deltaMToScreen(scene, item.dx, item.dy) : null;
      if (s._huAnchor && item._appearance) {
        s._huAnchor = Render.objectGroundAnchor(item._appearance, scene.textures, s._huAnchor);
      }
      s._worldLayer = container === scene.worldContainer ? Render.itemLayer(item) : WorldLayers.STANDING_PROP;
      configure(s, item);
    }
    i++;
  }
  const beforeRetire = pool.length;
  retireSpritePoolFrom(pool, i);
  if (pool.length !== beforeRetire) membershipChanged = true;
  if (membershipChanged && container === scene.worldContainer) scene._worldDepthMembershipDirty = true;
};

// Ground discs share their reach with gameplay, regardless of the source's
// sprite size. The baked circle marks the boundary of each source's effect.
Render.renderAuras = function renderAuras(scene, pool, list, project) {
  Render.renderPool(scene, pool, scene.auraContainer, list, (s, item) => {
    const { x, y } = project(item.dx, item.dy);
    const diameter = 2 * auraRadiusCells(item.aura) * CELL_PX;
    setTextureIfDifferent(s, item.aura.texture || 'aura_blight');
    s.setOrigin(0.5, 0.5).setDisplaySize(diameter, diameter)
      .setPosition(x, y).setAlpha(item.aura.alpha ?? 0.9);
    if (item.aura.tint != null) s.setTintFill(item.aura.tint);
  });
};

// A restrained gold rim makes shinies visible even on fully lit ground,
// where the multiply lightmap cannot brighten them further. The SHINE is
// a bright band sweeping the sprite's own pixels (Phaser 3.60+ preFX Shine).
// WebGL-only: under the Canvas fallback the shiny's light (Lighting.KINDS.shiny)
// and the spark marker (Render.canShine gates the star) carry it. Pooled sprites
// are reused, so every pool callback that can hold a shiny calls this EVERY
// frame, and the FX comes off the moment the slot holds something plain.
const SHINE_SPEED = 0.35;       // sweeps per second, roughly — a slow glint, not a strobe
const SHINE_LINE_W = 0.20;      // the band's width, as a fraction of the sprite
const SHINE_GRADIENT = 3;       // diagonal slope of the moving band
const SHINY_GLOW_PADDING = 9; // texture pixels reserved around the silhouette
// A shiny wears the gold glow and the sweep; an elite (glow false) the sweep
// alone over its baked vivid sheet (Render.vividTexture), so the rune circle
// and the creature's own art read clearly.
// Phaser 3.87's PreFX pipeline (the shine sweep and glow Render.setShine
// attaches) draws the sprite into its full-size FX target, then every FX
// pass into the small square targets, with the camera's SCISSOR still on.
// A camera over the whole canvas scissors nothing, so Phaser never notices.
// This game's main camera is the map square (_applyMapZoom's setViewport —
// every zoom but 1, and every heading-up turn), whose scissor is a band of
// canvas rows: it cuts the sprite in the full-size target along a straight
// line and empties the small targets, so a shiny prop vanishes or shows a
// slice of itself as the camera moves (the clipped-rock report). Lift the
// scissor for the pipeline's quad and put it back for the next ordinary
// batch; the circle mask is a stencil, which the pipeline restores itself,
// so the copy back to the game still clips to the map. Patched on the
// prototype, once, so the FX pipeline instance picks it up at call time.
Render.guardPreFxScissor = function guardPreFxScissor(PhaserNS = typeof Phaser !== 'undefined' ? Phaser : null) {
  const proto = PhaserNS?.Renderer?.WebGL?.Pipelines?.PreFXPipeline?.prototype;
  if (!proto || typeof proto.batchQuad !== 'function') return false;
  if (proto._scissorGuarded) return true;
  const batchQuad = proto.batchQuad;
  proto.batchQuad = function guardedBatchQuad() {
    const gl = this.gl;
    const had = !!gl && gl.isEnabled(gl.SCISSOR_TEST);
    if (had) gl.disable(gl.SCISSOR_TEST);
    try { return batchQuad.apply(this, arguments); }
    finally { if (had) gl.enable(gl.SCISSOR_TEST); }
  };
  proto._scissorGuarded = true;
  return true;
};

Render.setShine = function setShine(s, on, id, glow = true) {
  const fx = s && s.preFX;
  if (!fx) return false;
  if (on && Render.canShine(s.scene)) {
    if (glow && !s._shinyGlowFx) {
      s._shinyGlowPadding = fx.padding;
      fx.setPadding(Math.max(fx.padding, SHINY_GLOW_PADDING));
      // No inner glow: retain the sprite's own material and colour.
      s._shinyGlowFx = fx.addGlow(SHINY_TINT, 2.0, 0, false);
    }
    if (!glow && s._shinyGlowFx) dropShinyGlow(s, fx);
    if (!s._shineFx) s._shineFx = fx.addShine(SHINE_SPEED, SHINE_LINE_W, SHINE_GRADIENT, false);
    return true;
  }
  if (s._shineFx) {
    fx.remove(s._shineFx);
    s._shineFx = null;
  }
  if (s._shinyGlowFx) dropShinyGlow(s, fx);
  return false;
};
function dropShinyGlow(s, fx) {
  fx.remove(s._shinyGlowFx);
  s._shinyGlowFx = null;
  fx.setPadding(s._shinyGlowPadding);
  s._shinyGlowPadding = null;
}
// Disabled pre-FX uses the same light and spark cues as Canvas. A WebGL
// renderer alone does not imply that its optional FX pipeline was allocated.
Render.canShine = function canShine(scene) {
  const r = scene && scene.sys && scene.sys.game && scene.sys.game.renderer;
  return !!(r && typeof Phaser !== 'undefined' && r.type === Phaser.WEBGL && r.pipelines?.FX_PIPELINE);
};

// ── SPACE BENDS AROUND A POSSESSED OR ASCENDANT ELITE ──────────────────────
// A rank with `warp` (Combat.ELITE_RANKS) ripples and swirls the picture in a
// flattened disc around it: one camera post pass, attached only while such
// an elite is on screen so it costs nothing otherwise. It needs the device's
// graphics-FX opt-in (Render.canShine), like the shine: without it the rune
// circle's colour alone tells the rank. Up to ELITE_WARP.max discs, the
// first as drawObjects lists them (a crowd of warped elites is rare). Radius
// and pull are logical px at scale 1.
const ELITE_WARP = { max: 4, radiusPx: 40, pullPx: 2.5 };
const ELITE_WARP_FRAG = `
precision mediump float;
uniform sampler2D uMainSampler;
uniform vec2 uResolution;
uniform float uTime;
uniform vec4 uWarp[${ELITE_WARP.max}];
varying vec2 outTexCoord;
void main() {
  vec2 p = outTexCoord * uResolution;
  vec2 off = vec2(0.0);
  for (int i = 0; i < ${ELITE_WARP.max}; i++) {
    vec4 w = uWarp[i];
    if (w.z <= 0.0) continue;
    vec2 d = p - w.xy;
    d.y *= 2.0;
    float r = length(d) / w.z;
    if (r < 1.0 && r > 0.0001) {
      float fall = (1.0 - r) * (1.0 - r) * smoothstep(0.0, 0.25, r);
      vec2 dir = d / (r * w.z);
      float ph = uTime + float(i) * 1.7;
      off += dir * sin(r * 14.0 - ph * 3.0) * fall * w.w;
      off += vec2(-dir.y, dir.x * 0.5) * sin(ph * 1.3) * fall * w.w * 0.8;
    }
  }
  gl_FragColor = texture2D(uMainSampler, (p + off) / uResolution);
}`;
let EliteWarpPipeline = null;
function eliteWarpPipeline(scene) {
  const renderer = scene.sys?.game?.renderer;
  const Base = typeof Phaser !== 'undefined' && Phaser.Renderer?.WebGL?.Pipelines?.PostFXPipeline;
  if (!Base || !renderer?.pipelines || renderer.type !== Phaser.WEBGL) return false;
  if (!EliteWarpPipeline) {
    EliteWarpPipeline = class extends Base {
      constructor(game) {
        super({ game, name: 'EliteWarp', fragShader: ELITE_WARP_FRAG });
        this.discs = new Float32Array(ELITE_WARP.max * 4);
      }
      onPreRender() {
        this.set1f('uTime', this.game.loop.time / 1000);
        this.set4fv('uWarp', this.discs);
      }
      onDraw(target) {
        this.set2f('uResolution', target.width, target.height);
        this.bindAndDraw(target);
      }
    };
  }
  if (!renderer.pipelines.getPostPipeline?.('EliteWarp')) renderer.pipelines.addPostPipeline('EliteWarp', EliteWarpPipeline);
  return true;
}
// `discs` are { x, y, scale } in the scene's logical px (drawObjects'
// projection, before the camera's zoom).
Render.setEliteWarp = function setEliteWarp(scene, discs) {
  const cam = scene.cameras?.main;
  if (!cam || typeof cam.setPostPipeline !== 'function') return;
  const attached = () => {
    const p = cam.getPostPipeline('EliteWarp');
    return Array.isArray(p) ? p[0] : p;
  };
  if (!discs.length) {
    if (attached()) cam.removePostPipeline('EliteWarp');
    return;
  }
  if (!attached()) {
    if (!Render.canShine(scene) || !eliteWarpPipeline(scene)) return;
    cam.setPostPipeline('EliteWarp');
  }
  const pipe = attached();
  if (!pipe?.discs) return;
  pipe.discs.fill(0);
  const z = cam.zoom || 1;
  discs.slice(0, ELITE_WARP.max).forEach((d, i) => {
    // Post passes sample bottom-up: flip y into the target's frame.
    pipe.discs.set([d.x * z, cam.height - d.y * z, ELITE_WARP.radiusPx * d.scale * z, ELITE_WARP.pullPx * z], i * 4);
  });
};

// Announce only visible, revealed hostiles, once per identity in this scene.
// A pack shares one banner; a dialog defers it until the world is visible again.
Render.announceElites = function announceElites(scene, list, project) {
  if (!scene.flashEliteAppearance || !Number.isFinite(scene.viewSize)) return;
  const seen = scene._announcedElites ||= new Set();
  const arrivals = list.filter(({ c, dx, dy }) => {
    if (!c.id || seen.has(c.id) || !Combat.isElite(c) || !Combat.isEnemy(c) || Combat.isConcealed(c)) return false;
    const { x: sx, y: sy } = project(dx, dy);   // drawObjects' project is coords.js deltaMToScreen: {x, y}
    return sx >= scene.viewLeft && sy >= scene.viewTop
      && sx <= scene.viewLeft + scene.viewSize && sy <= scene.viewTop + scene.viewSize;
  });
  // A lone arrival is named by its rank (Combat.ELITE_RANKS label).
  if (arrivals.length && scene.flashEliteAppearance(arrivals.length, Combat.eliteRank(arrivals[0].c).label)) {
    for (const { c } of arrivals) seen.add(c.id);
  }
};

// Shared colour arithmetic for UI, creature and building material tints.
// Terrain transitions use native atlas masks, never colour ramps.
const mixHex = BiomeProfiles.mixHex;

// Watered tilled soil: a sprite tint on the `tilled_N` pad sprite (multiply
// by 0.54 per channel). The pad is baked at the pale dry look
// (textures.js TILLED_DRY_LIFT); this brings a watered bed back to the dark
// damp mean it had before the lift (the old 22%-black wash, ~0.78 of the
// unlifted pad).
const WATERED_TINT = 0x8a8a8a;
// Fog of war — the wash over land the player has never visited.
//
// Neutral grey separates unexplored land from night and cave darkness.
// A dense interior hides detail while the frontier still feathers smoothly.
const FOG_COLOR = 0x808080;
const FOG_ALPHA = 0.95;
// ── The frontier ramp ─────────────────────────────────────────────────────
// The fog does not arrive as a wall. Darkness by DISTANCE from the nearest
// revealed cell, in cells:
//
//   0 (revealed ground)   0
//   1 cell out            0.70
//   2 cells out           0.88
//   3 cells out and past  FOG_ALPHA
//
// The interior reaches FOG_ALPHA; only the frontier is softened.
//
// Between those samples the ramp is CONTINUOUS (smoothstep between the
// whole-cell entries, evaluated per texture pixel): any 32px alpha step reads as
// a UI element sitting on the world.
const FOG_RAMP_A = [0, 0.70, 0.88, FOG_ALPHA];
// How deep the ramp runs, in cells.
const FOG_RAMP_CELLS = FOG_RAMP_A.length - 1;
// The wash starts at the EDGE of explored ground, not at the centre of the last
// explored cell — the distance field measures cell centre to cell centre, so
// half a cell comes back off it. Without that the ramp is centred on the cell
// boundary and the outer half of every frontier cell the player HAS walked sits
// under half-strength fog, which is the one thing the wash may never do: it is
// the record of where you have been. With it the feather onto walked ground
// stays a feather and the darkness lands on the unknown side.
const FOG_EDGE_BIAS = 0.5;
// How far the distance field has to see beyond the cells it reports on: the
// full ramp, plus the cell the bias gives back.
const FOG_FIELD_R = FOG_RAMP_CELLS + 1;

// The ramp, sampled at an arbitrary distance in cells. Smoothstep between the
// table's whole-cell entries: zero slope at every knot, so the piecewise curve
// is smooth across them and no sample band shows.
function fogRampAlpha(d) {
  if (!(d > 0)) return 0;
  if (d >= FOG_RAMP_CELLS) return FOG_ALPHA;
  const i = d | 0, t = d - i;
  return FOG_RAMP_A[i] + (FOG_RAMP_A[i + 1] - FOG_RAMP_A[i]) * (t * t * (3 - 2 * t));
}

// ── The wisps ─────────────────────────────────────────────────────────────
// A smooth ramp alone is a clean gradient, and a clean gradient reads as a
// vignette — a lens effect, not weather. So the distance driving the ramp is
// perturbed by two octaves of value noise before it is sampled, which bends
// the iso-alpha lines into fingers and pockets: fog rolling over ground.
//
// Keyed on the cell's ABSOLUTE world position, which is the whole point: a
// jitter keyed on screen position crawls along the frontier as the player
// walks and reads as the fog boiling. Keyed on the world, the same tongue of
// fog sits over the same ground every time you come back to it.
//
// The push is TAPERED to nothing at both ends of the ramp (4u(1-u), peaking
// mid-ramp). That is not a nicety — it is what keeps the two claims the ramp
// makes intact: ground the player has actually walked never takes a wisp, and
// the deep interior still lands on FOG_ALPHA exactly. Only the frontier moves.
const FOG_WISP_CELLS = 1.7;   // lattice spacing of the base octave, in cells
const FOG_WISP_AMP = 1.1;     // peak push, in cells, at the middle of the ramp

function fogHash(ix, iy) {
  let h = Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Value noise in [0,1): a hash per lattice point, smoothstepped between them.
function fogNoise(x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const sx = (x - x0) * (x - x0) * (3 - 2 * (x - x0));
  const sy = (y - y0) * (y - y0) * (3 - 2 * (y - y0));
  const a = fogHash(x0, y0), b = fogHash(x0 + 1, y0);
  const c = fogHash(x0, y0 + 1), d = fogHash(x0 + 1, y0 + 1);
  const top = a + (b - a) * sx, bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

// Two octaves at absolute cell coordinates — the coarse one shapes the tongues,
// the fine one frays their edges. In [0,1), mean ~0.5.
function fogWisp(ax, ay) {
  const x = ax / FOG_WISP_CELLS, y = ay / FOG_WISP_CELLS;
  return fogNoise(x, y) * 0.65 + fogNoise(x * 2.7 + 19.3, y * 2.7 - 7.1) * 0.35;
}

// Distance, in cells, from every reported cell to the nearest REVEALED one.
//
// `bits` is a W×W row-major array of 0/1 (1 = the player has been to that cell)
// covering the reported window PLUS FOG_FIELD_R cells of margin on every side;
// the result is the inner D×D window, D = W - 2R, as 0 for revealed ground and
// a real distance — measured to the edge of explored ground, see FOG_EDGE_BIAS,
// and clamped at FOG_RAMP_CELLS — for everything else.
//
// Pure and exported so the ramp can be pinned headlessly — the drawing around
// it needs a canvas, this doesn't.
function fogDistField(bits, W, out) {
  const R = FOG_FIELD_R;
  const D = W - 2 * R;
  if (!out || out.length !== D * D) out = new Float32Array(D * D);
  for (let r = 0; r < D; r++) {
    for (let c = 0; c < D; c++) {
      const br = r + R, bc = c + R;
      if (bits[br * W + bc]) { out[r * D + c] = 0; continue; }
      // Nearest revealed cell in the kernel, as a squared distance. Rows whose
      // vertical offset alone already exceeds the best so far can't improve it.
      let best = R * R + 1;
      for (let dy = -R; dy <= R; dy++) {
        const dy2 = dy * dy;
        if (dy2 >= best) continue;
        const rowOff = (br + dy) * W + bc;
        for (let dx = -R; dx <= R; dx++) {
          if (!bits[rowOff + dx]) continue;
          const d2 = dx * dx + dy2;
          if (d2 < best) best = d2;
        }
      }
      const d = Math.sqrt(best) - FOG_EDGE_BIAS;
      out[r * D + c] = d > FOG_RAMP_CELLS ? FOG_RAMP_CELLS : d;
    }
  }
  return out;
}
if (typeof window !== 'undefined') window.fogDistField = fogDistField;

// Bilinear read of a D×D field at fractional cell coordinates (an integer lands
// exactly on that cell's own value, which is what keeps revealed ground at
// distance 0 no matter how finely the texture is sampled). Clamped at the edges.
function fogSample(arr, D, x, y) {
  if (!(x > 0)) x = 0; else if (x > D - 1) x = D - 1;
  if (!(y > 0)) y = 0; else if (y > D - 1) y = D - 1;
  const x0 = x | 0, y0 = y | 0;
  const x1 = x0 + 1 < D ? x0 + 1 : x0, y1 = y0 + 1 < D ? y0 + 1 : y0;
  const tx = x - x0, ty = y - y0;
  const a = arr[y0 * D + x0], b = arr[y0 * D + x1];
  const c = arr[y1 * D + x0], d = arr[y1 * D + x1];
  const top = a + (b - a) * tx, bot = c + (d - c) * tx;
  return top + (bot - top) * ty;
}

// The alpha the fog takes at one point, given the distance field around it.
// `fx`/`fy` are FIELD coordinates (integers on cell centres, 0 = the field's
// first reported cell); `ax`/`ay` the same point's absolute world cell, which
// is what the wisps are keyed on. Pure — the texture loop below is just this,
// ten thousand times.
function fogAlphaAt(dist, D, fx, fy, ax, ay) {
  let d = fogSample(dist, D, fx, fy);
  if (!(d > 0)) return 0;
  const u = d / FOG_RAMP_CELLS;
  d += FOG_WISP_AMP * (fogWisp(ax, ay) - 0.5) * 4 * u * (1 - u);
  return fogRampAlpha(d);
}

// Texture pixels per cell in the low-res buffer the wash is computed in. The
// field it samples only carries information at cell resolution, so painting it
// at 32 would be eight times the arithmetic for detail that isn't there — the
// wisps are the only sub-cell signal, and 8 samples a cell resolves them well
// past the point the upscale can show. Everything finer is left to the smooth
// upscale onto the full-size texture, which is the browser's job and free.
const FOG_SUB = 8;
// Cells the fog texture covers: the drawn range -1..VIEW_CELLS. The 1-cell halo
// is what lets the container scroll by a sub-cell fraction without exposing an
// unfogged edge.
const FOG_TEX_CELLS_PAD = 2;

// Scratch for the field and the texture axis, allocated on first use: the sizes
// derive from VIEW_CELLS, which app.js owns and which isn't readable when this
// file loads (same reason as the ring buffers below).
let _fogBits = null, _fogDist = null, _fogOpen = null;
let _fogAxis = null, _fogSq = null, _fogFlat = null;

// The revealed bits around the player, and the distance field over them.
//
// This reads the fog masks DIRECTLY rather than reusing drawCells' `seen` ring:
// a cell at the edge of the drawn range needs bits FOG_FIELD_R cells further
// out than that ring carries, and widening the ring would put the extra cells
// on the per-frame path for the sake of a pass that rebuilds a few times a
// second. The tile-run trick is the same one the ring scan uses — the window
// spans at most a 2×2 block of tiles, so this resolves a handful of masks, not
// one per cell.
//
// Returns D, the edge of the field, which covers -2..VIEW_CELLS+1: one cell
// beyond the drawn range on each side, so the bilinear read at the very edge of
// the texture still has a neighbour to interpolate towards.
const _fogScratchCell = {};
function fogFieldAround(scene, baseIX, baseIY, half) {
  const D = VIEW_CELLS + 4;
  const W = D + 2 * FOG_FIELD_R;
  if (!_fogBits || _fogBits.length !== W * W) {
    _fogBits = new Uint8Array(W * W);
    _fogDist = new Float32Array(D * D);
    _fogOpen = new Float32Array(D * D);
  }
  const haveFog = (typeof Fog !== 'undefined');
  const off = FOG_FIELD_R + 2;          // bits index 0 is cell -2-R
  // Each row resolved on ITS tile row's grid (a mask is sized by its row's
  // cell count), with the row band's column shift (coords.js viewBand) so a
  // band across a grid-stepping seam reads the cells drawn in its slots.
  const pc = scene.cellsForRow ? viewAnchorCell(scene) : null;
  const t = _fogScratchCell;
  let mTx = NaN, mTy = NaN, mMask = null;
  for (let r = 0; r < W; r++) {
    const ay = baseIY + (r - off) - half;
    const band = viewBand(scene, pc, ay);
    absCellToTile(scene, baseIX + band.dX, ay, t);
    const ty2 = t.ty, iy2 = t.iy, N = t.n;
    const shift = absColShift(scene, ty2);
    for (let c = 0; c < W; c++) {
      const lx = baseIX + (c - off) - half + band.dX - shift;
      const tx2 = Math.floor(lx / N);
      if (tx2 !== mTx || ty2 !== mTy) {
        mTx = tx2; mTy = ty2;
        mMask = haveFog ? Fog.maskFor(tx2, ty2) : null;
      }
      _fogBits[r * W + c] = mMask ? Fog.bit(mMask, iy2 * N + (lx - tx2 * N)) : 0;
    }
  }
  _fogDist = fogDistField(_fogBits, W, _fogDist);
  return D;
}

// The low-res buffer the wash is computed into, plus its ImageData. One colour
// at varying alpha, so the RGB bytes are written once at creation and only the
// alpha channel is touched per repaint.
function fogScratch(scene, N) {
  let s = scene._fogBuf;
  if (!s || s.n !== N) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = N;
    const ctx = canvas.getContext('2d');
    s = scene._fogBuf = { n: N, canvas, ctx, img: ctx.createImageData(N, N) };
    const d = s.img.data;
    const r = (FOG_COLOR >> 16) & 255, g = (FOG_COLOR >> 8) & 255, b = FOG_COLOR & 255;
    for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; }
  }
  return s;
}

// Repaint the fog texture: the alpha field at FOG_SUB samples per cell, then
// one smooth upscale onto the full-size canvas texture.
//
// The upscale is where the last of the pixel grid goes. The field only knows
// things at cell resolution and the wisps at FOG_SUB; drawing the buffer up to
// CELL_PX with smoothing on turns both into a continuous wash, and Phaser then
// blits the result 1:1 so no texture filter mode (this game runs pixelArt, i.e.
// NEAREST everywhere) can put the steps back.
//
// The cost is paid per CELL CROSSING, not per frame (see the dirty gate at the
// call site), and the FLAT-SQUARE skip below keeps even that proportional to
// the length of the frontier rather than to the area of the screen: bilinear
// interpolation between four equal corners is that value, and a wisp is tapered
// to nothing at both ends of the ramp, so a lattice square whose four cells are
// all revealed — or all past the ramp — is one constant, exactly. Typically
// only the band along the frontier is actually computed. That matters most
// while tiles are still landing, which is the one window where this runs every
// frame and also, veil and all, the window where most squares are constant.
function paintFogTexture(scene, VEIL, anyVeil, baseIX, baseIY, half) {
  const D = fogFieldAround(scene, baseIX, baseIY, half);
  const N = (VIEW_CELLS + FOG_TEX_CELLS_PAD) * FOG_SUB;
  const s = fogScratch(scene, N);
  const data = s.img.data;
  const dist = _fogDist;
  const open = _fogOpen;
  const SQ = D - 1;                      // lattice squares along an edge
  // Field coordinate of each texture axis sample, and the lattice square it
  // falls in. Cell -1 is field index 1 (the field starts at cell -2), and a
  // sample sits at the centre of its sub-pixel, so index i of cell c lands at
  // c + 2 + (i + 0.5)/FOG_SUB - 0.5 — always inside the field, never on its
  // last row or column, so the square index needs no clamping.
  if (!_fogAxis || _fogAxis.length !== N) {
    _fogAxis = new Float32Array(N);
    _fogSq = new Int32Array(N);
  }
  for (let i = 0; i < N; i++) {
    _fogAxis[i] = 1 + (i + 0.5) / FOG_SUB - 0.5;
    _fogSq[i] = _fogAxis[i] | 0;
  }
  // The UNMAPPED VEIL, as a per-cell gate. A cell whose tile hasn't arrived is
  // already drawn as the animated survey-line fog that means "loading", and
  // stacking the wash on that would smother the one thing it exists to show —
  // so the fog is held off it and picks the cell up the moment its tile lands.
  // Sampled bilinearly like everything else, so the handover has no hard edge.
  if (anyVeil) {
    for (let r = 0; r < D; r++) {
      for (let c = 0; c < D; c++) open[r * D + c] = VEIL(c - 2, r - 2) >= 1 ? 0 : 1;
    }
  }
  // Which lattice squares are constant: 1 = no wash at all, 2 = full FOG_ALPHA,
  // 0 = the frontier, compute it properly.
  if (!_fogFlat || _fogFlat.length !== SQ * SQ) _fogFlat = new Uint8Array(SQ * SQ);
  for (let r = 0; r < SQ; r++) {
    for (let c = 0; c < SQ; c++) {
      const i0 = r * D + c, i1 = i0 + D;
      const d0 = dist[i0], d1 = dist[i0 + 1], d2 = dist[i1], d3 = dist[i1 + 1];
      const shut = anyVeil && !open[i0] && !open[i0 + 1] && !open[i1] && !open[i1 + 1];
      const clear = (d0 === 0 && d1 === 0 && d2 === 0 && d3 === 0);
      const deep = (d0 === FOG_RAMP_CELLS && d1 === FOG_RAMP_CELLS
                 && d2 === FOG_RAMP_CELLS && d3 === FOG_RAMP_CELLS);
      const lit = !anyVeil || (open[i0] === 1 && open[i0 + 1] === 1
                            && open[i1] === 1 && open[i1 + 1] === 1);
      _fogFlat[r * SQ + c] = (clear || shut) ? 1 : (deep && lit) ? 2 : 0;
    }
  }
  const deepByte = FOG_ALPHA * 255;
  let i = 3;                             // the alpha byte of pixel 0
  for (let py = 0; py < N; py++) {
    const fy = _fogAxis[py];
    const wy = baseIY + fy - 2 - half;   // field coord → absolute world cell
    const sqRow = _fogSq[py] * SQ;
    for (let px = 0; px < N; px++) {
      const flat = _fogFlat[sqRow + _fogSq[px]];
      if (flat) { data[i] = flat === 1 ? 0 : deepByte; i += 4; continue; }
      const fx = _fogAxis[px];
      let a = fogAlphaAt(dist, D, fx, fy, baseIX + fx - 2 - half, wy);
      if (a > 0 && anyVeil) a *= fogSample(open, D, fx, fy);
      data[i] = a * 255;
      i += 4;
    }
  }
  s.ctx.putImageData(s.img, 0, 0);
  // 'copy' rather than a clearRect + default source-over: the upscale covers
  // every pixel of the texture, so clearing first is a second full-canvas pass
  // for nothing.
  const tex = scene.fogTex, tc = tex.context;
  // Plain bilinear (the default quality), not 'high': the field being upscaled is
  // already smooth, so a costlier resampler buys under one alpha step of
  // accuracy for several times the milliseconds.
  tc.imageSmoothingEnabled = true;
  tc.globalCompositeOperation = 'copy';
  tc.drawImage(s.canvas, 0, 0, N, N, 0, 0, tex.width, tex.height);
  tc.globalCompositeOperation = 'source-over';
  tex.refresh();
}
// Test seams for the frontier ramp — the field, its alpha ladder and the wisp
// taper are pure enough to pin headlessly; only the upscale needs a canvas.
if (typeof window !== 'undefined') {
  window.fogRampAlpha = fogRampAlpha;
  window.fogAlphaAt = fogAlphaAt;
  window.fogSample = fogSample;
  window.fogWisp = fogWisp;
  window.FOG_RAMP_A = FOG_RAMP_A;
  window.FOG_RAMP_CELLS = FOG_RAMP_CELLS;
  window.FOG_FIELD_R = FOG_FIELD_R;
  window.FOG_EDGE_BIAS = FOG_EDGE_BIAS;
  window.FOG_SUB = FOG_SUB;
  window.FOG_ALPHA = FOG_ALPHA;
  window.FOG_COLOR = FOG_COLOR;
}
// Scratch buffers for drawCells' per-frame ring scan, reused across frames.
// Allocated on first use (their size derives from VIEW_CELLS, which app.js
// defines); the scan overwrites every element before it reads it.
let _ringTypes  = null;
let _ringOwners = null;
let _ringUnclaimed = null;
let _ringGroundColor = null;
let _ringSyntheticBuilding = null;
// Each ring slot's cell, resolved ONCE per pass: its absolute key (coords.js
// encoding) and its tile + local cell on that tile's own grid — every per-cell
// lookup below reads these rather than re-deriving a tile from cellsPerTile
// arithmetic (a tile's grid is its ROW's; rows differ). _ringPhase is each
// ring row's screen-px column phase (coords.js viewBand; 0 on every row that
// shares the anchor row's grid).
let _ringAX = null, _ringAY = null, _ringTX = null, _ringTY = null;
let _ringIX = null, _ringIY = null, _ringPhase = null;
const _ringScratch = {};
// Flat [sx, sy, southFaceDepth] triples for the unclaimed-building wash. Reused
// every frame — the pass runs for every visible building cell, and a fresh
// array per frame is garbage the render loop can't afford. CASTLES ARE NOT IN
// HERE: their unclaimed look is baked into the stone they're drawn with, so a
// tier-12 cell never reaches the wash.
const _washCells = [];
// The shade an unclaimed building takes: 35% of the way to dark green, then a
// cold near-black murk at low alpha (the fog-of-war idea at a fraction of the
// strength). Two passes because they do different jobs: the green says "not
// yours", the murk says "unlit, nobody home", and each tunes independently.
//
// The numbers live in textures.js (UNCLAIMED_SHADE) because a CASTLE doesn't
// take this wash at all any more — its stone, turret and court floor are BAKED
// in a second palette put through the same transform. Read from there so the
// painted houses and the baked castles can't drift apart. The literals are the
// headless fallback: render.js loads in the node suite, textures.js can't.
const _USH = (typeof UNCLAIMED_SHADE !== 'undefined') ? UNCLAIMED_SHADE : null;
const UNCLAIMED_WASH = _USH ? _USH.wash : 0x1e3b24;
const UNCLAIMED_WASH_A = _USH ? _USH.washA : 0.35;
const UNCLAIMED_MURK = _USH ? _USH.murk : 0x05070c;
const UNCLAIMED_MURK_A = _USH ? _USH.murkA : 0.12;
// White lerped UNCLAIMED_WASH_A of the way to the wash — the multiply tint that
// lands a sprite roughly where the wash lands the ground under it.
const UNCLAIMED_SPRITE_TINT = (() => {
  const ch = (sh) => {
    const washed = lerp(255, (UNCLAIMED_WASH >> sh) & 255, UNCLAIMED_WASH_A);
    return Math.round(lerp(washed, (UNCLAIMED_MURK >> sh) & 255, UNCLAIMED_MURK_A));
  };
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
})();
// unclaimedShade() is a dozen float ops and the court-floor colour resolution
// below asks for it up to five times per castle cell per frame (the fill, the
// four border comparisons). There are six colours in the whole game that ever
// reach it, so memoise.
const _shadeMemo = new Map();
const _shadeOnce = (n) => {
  if (typeof unclaimedShade !== 'function') return n;
  let v = _shadeMemo.get(n);
  if (v === undefined) { v = unclaimedShade(n); _shadeMemo.set(n, v); }
  return v;
};
// (Tints compose with util.js's mulTint — channel-wise multiply — so an
// unclaimed shop keeps its role colour AND takes the wash, instead of one
// replacing the other.)
// ── The out-of-reach dim, in ONE place ────────────────────────────────────
// Lighting.profile derives the lightmap's ambient, plateau and edge from these
// two numbers (the lightmap is the only lighting pass; no sprite tint composes
// them — spriteTint below): the biome's `dim` at 0.38 on the surface, so
// unlit ground still reads as its biome after dark, and pure black deepening
// a step per level underground, where the torch bubble's contrast against
// dead rock is the whole readability budget.
Render.reachDimColor = (scene) =>
  ((scene.depth ?? 0) > 0 ? 0x000000 : (scene._atmos ? scene._atmos.dim : 0x000000));
Render.reachDimAlpha = (scene) => {
  const d = scene.depth ?? 0;
  return d > 0 ? Math.min(0.88, 0.74 + 0.06 * (d - 1)) : 0.38;
};

// One reversible building-art selection; query choice is per page, never saved.
Render.buildingArtStyle = (() => {
  const choice = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('buildingArt') : null;
  return choice === 'legacy' ? 'legacy' : 'procedural';
})();
Render.proceduralBuildings = () => Render.buildingArtStyle === 'procedural' && typeof BuildingStyles !== 'undefined';
Render.BUILDING_STYLE_ROLES = Object.freeze({
  // Role palettes follow the approved house sprites (assets/Objects/Approved/
  // house*.png): cream siding under red tile; the smithy uses grey stone
  // under charcoal slate, the trader's grey walls under slate. Shop lines keep their
  // own roof colours below so a line reads from the street.
  plain: { style: 'multistorey', palette: { wall: 0xddb49b, roof: 0xb45c3a, trim: 0x954a39 } },
  // Home: the player's house (building_overlay.js drawHome) — the plain house's cream under its red tile.
  trailer: { style: 'multistorey', palette: { wall: 0xddb49b, roof: 0xb45c3a, trim: 0x954a39 } },
  workshop: { style: 'whitewash', palette: { wall: 0xb69a70, roof: 0x66837e, trim: 0x70533d } },
  blacksmith: { style: 'multistorey', palette: { wall: 0x92958f, roof: 0x555b60, trim: 0x626961 } },
  trader: { style: 'japanese', palette: { wall: 0xbababa, roof: 0x6f9093, trim: 0x954a39 } }, shop: { style: 'japanese' },
  wizard: { style: 'pyramid', palette: { wall: 0x8c8796, roof: 0x8b78a8, trim: 0xc6afcf } },
  turret: { style: 'fort' },
  // No `fort` row: a fort is never a generated body. building_overlay.js draws
  // its palisade rim and leaves the gambling-hall sprite (house_fort) standing.
  wreck: { style: 'ruin' },
});
Render.BUILDING_STYLE_SHOPS = Object.freeze({
  seed: { style: 'adobe', palette: { roof: 0x82916b } },
  supply: { style: 'whitewash', palette: { roof: 0xb09a69 } },
  potion: { style: 'pyramid', palette: { roof: 0x957ca9, trim: 0xc7accf } },
  relic: { style: 'pyramid', palette: { roof: 0x6e9a91, trim: 0xa8c2a1 } },
  pet: { style: 'japanese', palette: { roof: 0x8b9678 } },
  book: { style: 'japanese', palette: { roof: 0x967577 } },
});
Render.buildingProfileFor = (o, scene) => {
  const role = Houses.displayRole(scene.save, o);
  const theme = role === 'shop' ? scene.shopLine?.(o)?.theme ?? scene.save?.shopLines?.[o.id] ?? Shops.lineFor(scene.save, o)?.theme : null;
  return Render.BUILDING_STYLE_SHOPS[theme] || Render.BUILDING_STYLE_ROLES[role] || Render.BUILDING_STYLE_ROLES.plain;
};
// Gameplay ranks, not the footprint's biome tier (9/11/12), set floor count.
// Higher ranks can add ornament later; their baseline remains two storeys.
Render.buildingStoreysFor = (o, scene) => {
  if (o?.id && o.id === scene.save?.starterShopId) return HomeArea.storeys(scene.save);
  if (scene.buildingStoreys != null) return scene.buildingStoreys;
  const tier = Shops.shopTier(scene.save, o, Houses.displayRole(scene.save, o));
  return tier == null ? null : tier >= 2 ? 2 : 1;
};
Render.buildingStyleFor = (o, scene) => Render.buildingProfileFor(o, scene).style;
Render.hiveSpec = (o, scene) => typeof Hives !== 'undefined' && Hives.isActive(scene.save, o)
  ? Hives.KINDS[o.hive] : null;
Render.hiveLabel = (o, scene) => {
  const spec = Render.hiveSpec(o, scene);
  return spec ? `${spec.name} · ${Math.ceil(Hives.health(scene.save, o))}/${spec.hp} HP` : null;
};
// Site offers and blessed restorations share the shiny visual cue without
// acquiring the Magic Hammer's trade discount or turret damage bonus.
Render.buildingShines = (save, o) => !!o && o.kind === 'house'
  && !!(Houses.isShinyHouse(save, o) || Houses.wreckOffer?.(save, o) || Houses.isBlessedSite?.(save, o));
// A shining building offers the warm shiny light but never the floating
// sparkle star: its cue is its own material (Render.SHINY_BUILDING).
Render.buildingShineItems = (scene, items) => items
  .filter(item => Render.buildingShines(scene.save, item.o))
  .map(item => ({ id: item.o.id, dx: item.dx, dy: item.dy, building: true }));
// THE SHINY BUILDING MATERIAL — one table for every renderer. The paint
// leans `mix` of the way toward itself multiplied by `tint` (a gilded cast
// that keeps the role's hue), and a pale diagonal band (`bandPx` wide, one
// every `periodPx` of screen, drifting at `speedPx` a second) lifts it by
// `strength`. Low-poly meshes and authored shells apply it in their fragment
// shaders (Render.shinyBuildingGlsl); legacy sprites take `tint` as a multiply
// tint and Phaser's shine FX. Screen-space, so it costs one uniform a frame.
Render.SHINY_BUILDING = Object.freeze({ tint: 0xffd889, mix: 0.45, bandPx: 22, periodPx: 420, speedPx: 140, strength: 0.32 });
Render.shinyBuildingGlsl = (() => {
  const S = Render.SHINY_BUILDING, f = n => Number(n).toFixed(4);
  const t = [(S.tint >> 16) & 255, (S.tint >> 8) & 255, S.tint & 255].map(c => f(c / 255)).join(',');
  return `vec3 shinyBuildingPaint(vec3 paint,vec2 frag,float time){
    paint=mix(paint,paint*vec3(${t}),${f(S.mix)});
    float d=mod(frag.x+frag.y-time*${f(S.speedPx)},${f(S.periodPx)})-${f(S.periodPx / 2)};
    float band=1.0-smoothstep(0.0,${f(S.bandPx / 2)},abs(d));
    return paint+(vec3(1.0)-paint)*band*${f(S.strength)};
  }`;
})();
// The sprite's multiply tint: white leaned `mix` of the way toward `tint`,
// the shader's gilded cast without the band.
Render.shinyBuildingSpriteTint = (() => {
  const S = Render.SHINY_BUILDING, lerp = sh => Math.round(255 + (((S.tint >> sh) & 255) - 255) * S.mix) << sh;
  return lerp(16) | lerp(8) | lerp(0);
})();
// Without a shader (BuildingStyles prisms) the same cast tints the palette.
Render.shinyBuildingPalette = palette => Object.fromEntries(Object.entries(palette)
  .map(([key, c]) => [key, typeof c === 'number' ? mulTint(c, Render.shinyBuildingSpriteTint) : c]));
// Seconds on the shared shine clock, wrapped so float precision holds.
Render.shinyBuildingTime = () => (Date.now() % 3600000) / 1000;
Render.proceduralHouse = (o, scene) => !Render.hiveSpec(o, scene) && Render.proceduralBuildings()
  && typeof BuildingOverlay !== 'undefined' && BuildingOverlay.enabled()
  && (scene.depth ?? 0) === 0 && scene._proceduralBuildings?.has(o.id);
// Map sprites and restoration cards use the original role artwork.
Render.houseTextureFrame = (role, o, scene, theme) => {
  const hive = Render.hiveSpec(o, scene);
  if (hive) return hive.frame;
  if (role === 'plain') return 'front';
  if (role === 'wizard') return 3;
  if (role === 'turret') return CastleStyles.get(CastleStyles.TURRET_STYLE).towerFrame;
  return undefined;
};
// Baked unclaimed art already contains its wear: never apply a second wash.
Render.houseTextureKey = (role, o, scene) => {
  const hive = Render.hiveSpec(o, scene);
  if (hive) return hive.texture;
  // Home (the player's house) has no sprite: the building overlay draws it
  // from its footprint — walls, doorway and roof (building_overlay.js
  // drawHome). A null key is an invisible sprite (resolveAppearance).
  if (role === 'trailer') return null;
  if (role === 'plain') return 'house';
  if (role === 'workshop') return 'house_blacksmith';
  if (role === 'wizard') return 'shrine';
  if (role === 'turret') return 'tower';
  return `house_${role}`;
};

// The multiply tint a world sprite wears, resolved in ONE place: the biome's
// tint, then — for a house that isn't the player's — the derelict wash.
//
// NOT in here: the out-of-reach dim. The lightmap (src/lighting.js) sits ABOVE
// the sprites and dims every one of them with the ground it stands on, so a
// wreck outside the bubble goes dark by the same amount as its footprint with
// no help from here; composing a dim here would darken it twice. Nor a shiny
// sheen: a shiny tree GLOWS (Lighting.KINDS.shiny) and, under WebGL, glints
// (Render.setShine) — both set in drawObjects.
// Pure (object + scene in, a colour out), which is also what makes it
// auditable headlessly: test/node/wreck_dim.test.js drives it directly.
Render.spriteTint = function spriteTint(o, scene, textureKey) {
  let tint = o.kind === 'mineralrock' ? mineralRockTint(o) : 0xffffff;
  // Rocks use their authored palette or their zone's runtime theme; other primary interactables
  // may use their biome's tint. The cell's terrain was stamped as `_biome` at worldgen
  // time. A spec.after hook (e.g. mineralrock tier shading) may still override.
  if (o.kind !== 'mineralrock' && typeof BiomeProfiles !== 'undefined' && o._biome != null) {
    const bt = BiomeProfiles.tint(o._biome, o.kind);
    if (bt) tint = bt;
  }
  // A HOUSE that isn't the player's takes the derelict wash as a multiply
  // tint: white lerped toward the wash colour (UNCLAIMED_SPRITE_TINT), so
  // mid-tones darken and the art keeps its shading. Houses get no role tint:
  // a themed shop carries its own house_<role> sprite. Art baked unclaimed
  // (`unclaimedArt` in ASSETS — the wreck, the unclaimed fort) already wears
  // it, so it is exempt rather than shaded twice.
  if (o.kind === 'house' && scene.isClaimedKey && !scene.isClaimedKey(o.id)) {
    // Appearance already resolved the owner's role and selected this texture.
    // Read that result rather than resolving house ownership a second time.
    const baked = typeof ASSETS !== 'undefined' && ASSETS[textureKey]?.unclaimedArt;
    if (!baked) tint = mulTint(tint, UNCLAIMED_SPRITE_TINT);
  }
  if (Render.buildingShines(scene.save, o)) tint = mulTint(tint, Render.shinyBuildingSpriteTint);
  return tint;
};

// Parallel ring: per-cell "unmapped veil" strength, 0..1. 1 = the cell's map
// tile hasn't loaded (the cell is stamped UNMAPPED_T and renders as fog with
// the survey-line shimmer — the tile-loading indicator); values in between =
// the tile JUST landed and the fog is fading off the freshly revealed ground.
let _ringVeil = null;
// Render-only pseudo-terrain for cells whose tile isn't loaded yet. Never
// written into a tile's grid — spawners, movement and interaction all read
// the real grid, so this can't leak into gameplay. COLORS[30] is the fog
// base; BIOME_TEX[30] the animated shimmer.
const UNMAPPED_T = 30;
// How long the fog takes to fade off a tile once its grid arrives. The stamp
// lives on the tile entry (first frame the renderer SEES it loaded), so the
// reveal happens exactly once per cache entry, at the loading frontier.
const UNMAPPED_REVEAL_MS = 600;
// AN ARRIVAL FADES IN (owner, Oct 2026: "trees sometimes suddenly appear").
// An object first drawn WELL INSIDE the view — nearer the anchor than
// `innerM`, a cell short of the visible rim — cannot have walked in from the
// edge: it was put there while the view was on it (a late Overpass bin
// swapping the tile for one with its detected trees, a spawn pass adding to
// a tile already on screen, a rebuild). It rises from clear to whole over
// the tile reveal's own time, UNMAPPED_REVEAL_MS, the sprite and its shadow
// together; an object first seen at the rim, or seen before, draws whole at
// once. The first-seen stamp is kept PER RECORD in a WeakMap — never on the
// record, which may be a save record (a planted tree) that JSON.stringify
// would carry into the save — so the one fade is per object, not per sprite
// slot, and a tile rebuild (new records) earns one.
const _arrivals = new WeakMap();
// A record the pass MINTS afresh every frame (placedAs's lamps, scarecrows
// and fires; a stump's view of its tree) is a new object each pass, so keyed
// by identity it was "first seen" every frame and, inside the inner view,
// stayed clear for good: lit roadside lamps vanished as they neared the
// player. Render.mintedArrival gives such a record a stable stand-in key by
// kind and id, carried from frame to frame only while it is still drawn —
// one culled out and back walks in at the rim again.
const _mintedKey = new WeakMap();
let _mintedLive = new Map(), _mintedPrev = new Map();
Render.mintedArrival = function mintedArrival(o) {
  const id = `${o.kind}:${o.id}`;
  const key = _mintedLive.get(id) || _mintedPrev.get(id) || {};
  _mintedLive.set(id, key);
  _mintedKey.set(o, key);
  return o;
};
// drawObjects opens each pass with this: last pass's keys stay claimable.
Render.mintedArrivalFrame = function mintedArrivalFrame() {
  _mintedPrev = _mintedLive;
  _mintedLive = new Map();
};
Render.arrivalAlpha = function arrivalAlpha(o, dx, dy, now, innerM) {
  o = _mintedKey.get(o) || o;
  let seen = _arrivals.get(o);
  if (!seen) _arrivals.set(o, seen = { ms: now, arriving: Math.hypot(dx, dy) <= innerM });
  if (!seen.arriving) return 1;
  const a = (now - seen.ms) / UNMAPPED_REVEAL_MS;
  if (a >= 1) { seen.arriving = false; return 1; }
  return Math.max(0, a);
};
// Is this record mid-fade (a still frame must keep reconfiguring it)?
Render.arriving = function arriving(o) { return !!_arrivals.get(_mintedKey.get(o) || o)?.arriving; };
// Reused across frames — cells currently mid-reveal, as (sx, sy, alpha)
// triples for the veil pass on the lighting layer.
const _fadeRects = [];

// Which biome is the player IN? The viewport straddles several, so take the
// MODE of the visible 11x11, re-sampled only on cell crossings (between
// crossings the answer cannot change). The sampled target is then EASED toward
// (~1.5 s) rather than snapped to.
const ATMOS_EASE_S = 1.5;
// Ground-plane wash strength. Enough to grade the ground toward the biome's
// dead air, low enough that the terrain textures the biomes are told apart by
// still read through it. Above ~0.20 the textures start to disappear.
const ATMOS_GROUND_A = 0.16;
// Rim haze — ramp depth in px and its alpha at the very edge. The falloff is
// quadratic so the haze is dense in the outer few px and gone well before the
// reach bubble.
const ATMOS_RIM_PX = 30;
const ATMOS_RIM_A = 0.44;

// Mode of the rendered VIEW_CELLS x VIEW_CELLS window. `types` carries a 2-cell
// halo on every side (see the RING gather in drawCells); skip it so off-screen
// cells can't vote.
function sampleDominantBiome(types, RING) {
  const counts = new Map();
  let bestType = 0, bestN = -1;
  for (let r = 2; r < RING - 2; r++) {
    for (let c = 2; c < RING - 2; c++) {
      const t = types[r * RING + c];
      const n = (counts.get(t) || 0) + 1;
      counts.set(t, n);
      if (n > bestN) { bestN = n; bestType = t; }
    }
  }
  return bestType;
}

// Unpack/pack helpers for the eased colour. The easing state is kept as FLOAT
// channels, not as a packed int that gets re-rounded every frame: at 60 fps one
// frame of a 1.5 s ease moves a channel by well under 1/255, so rounding to an
// int each step snaps it straight back and the transition STALLS partway —
// leaving the world permanently stuck between two biomes' air.
const _chans = (hex) => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
const _pack = (c) => (Math.round(c[0]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[2]);
const _easeInto = (cur, target, t) => {
  cur[0] += (target[0] - cur[0]) * t;
  cur[1] += (target[1] - cur[1]) * t;
  cur[2] += (target[2] - cur[2]) * t;
};

// Resolve (and ease) the scene's live atmosphere. Returns null when the biome
// registry isn't loaded — every caller then falls back to the old flat black,
// so the renderer still works standalone (node tests, bare harness pages).
function updateAtmos(scene, types, RING, cellChanged) {
  if (typeof BiomeProfiles === 'undefined' || !BiomeProfiles.atmos) return null;
  let a = scene._atmos;
  if (!a) a = scene._atmos = { hazeF: null, dimF: null, targetType: null, lastMs: 0, rimKey: -1 };
  if (cellChanged || a.targetType == null) {
    a.targetType = sampleDominantBiome(types, RING);
    const t = BiomeProfiles.atmos(a.targetType);
    a.hazeT = _chans(t.haze);
    a.dimT  = _chans(t.dim);
  }
  const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
  // Clamp dt: a backgrounded tab resumes with a huge delta, which would snap
  // the ease and defeat the point of having one.
  const dt = a.lastMs ? Math.min(0.25, (now - a.lastMs) / 1000) : 0;
  a.lastMs = now;
  if (!a.hazeF) {                 // first frame — adopt the target outright
    a.hazeF = a.hazeT.slice();
    a.dimF  = a.dimT.slice();
  } else {
    const t = Math.min(1, dt / ATMOS_EASE_S);
    _easeInto(a.hazeF, a.hazeT, t);
    _easeInto(a.dimF,  a.dimT,  t);
  }
  a.haze = _pack(a.hazeF);
  a.dim  = _pack(a.dimF);
  return a;
}

// Rim haze: nested 1px strokes ramping inward from the viewport edge, the same
// technique (and for the same reason — Phaser Graphics has no gradient fill) as
// the black vignette baked in app.js create(). Unlike that one this layer is
// biome-coloured, so it has to be rebuilt when the eased colour moves. Rebuild
// only when the colour changes VISIBLY (quantised to 3 bits per channel): the
// ease is continuous, and rebuilding ATMOS_RIM_PX strokes every frame is
// exactly the per-frame Graphics churn the rest of this file works to avoid.
function drawAtmosRim(scene, haze) {
  const g = scene.atmosRimGfx;
  if (!g) return;
  const key = ((haze >> 21) & 0x7) << 6 | ((haze >> 13) & 0x7) << 3 | ((haze >> 5) & 0x7);
  if (scene._atmos.rimKey === key) return;
  scene._atmos.rimKey = key;
  g.clear();
  for (let i = 0; i < ATMOS_RIM_PX; i++) {
    const t = 1 - i / ATMOS_RIM_PX;             // 1 at the rim -> 0 inward
    g.lineStyle(1, haze, ATMOS_RIM_A * t * t);
    g.strokeRect(
      scene.viewLeft + i + 0.5, scene.viewTop + i + 0.5,
      scene.viewSize - 2 * i - 1, scene.viewSize - 2 * i - 1,
    );
  }
  if (g.flush) g.flush();   // BAKED (app.js): one upload per haze change
}

// Compare the exact inputs to retained tiled walls. Ring buffers are shared
// scratch storage, so snapshots must be copied on rebuild rather than retained
// by reference. Heading and subcell pan deliberately do not invalidate them.
Render.tiledWallsDirty = function (scene, key, types, owners, unclaimed, synthetic, phases) {
  const previous = scene._tiledWallFrame;
  const same = (a, b) => {
    if (!a || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  };
  if (previous && previous.key === key && same(previous.types, types)
    && same(previous.owners, owners) && same(previous.unclaimed, unclaimed)
    && same(previous.synthetic, synthetic) && same(previous.phases, phases)) return false;
  scene._tiledWallFrame = { key, types: types.slice(), owners: owners.slice(),
    unclaimed: unclaimed.slice(), synthetic: synthetic.slice(), phases: phases.slice() };
  return true;
};

// Tiled walls stay with the building background, below every world object.
Render.rampartPiece = function (scene, groundY, rank = 1) {
  const pool = scene._rampartPool || (scene._rampartPool = []);
  const i = scene._rampartPoolUsed++;
  let sprite = pool[i];
  if (!sprite) {
    sprite = scene.add.graphics();
    scene.buildingWallContainer.add(sprite);
    pool.push(sprite);
  }
  sprite.setVisible(true);
  scene._uprightPieces.push({ sprite, groundY, rank });
  return sprite;
};

// Camouflage uses the same art and scale as its neighbouring wildplants.
Render.drawCreatureDisguise = function (sprite, creature, sx, sy, now) {
  if (!Combat.isDisguised(creature)) return false;
  const disguise = EnemyRoster.get(creature.kind).disguise;
  const look = wildplantSprite({ crop: disguise.crop, _plantArt: disguise.look });
  sprite.anims?.stop();
  sprite.setTexture(look.sheet, look.frame || 0);
  sprite.setCrop();
  sprite.setOrigin(0.5, 0.5).setScale(look.scale || 2).setPosition(Math.round(sx), Math.round(sy));
  const phase = (now + strHash31(creature.id || '')) / disguise.wigglePeriodMs * Math.PI * 2;
  sprite.setRotation(Math.sin(phase) * disguise.wiggleRadians).setFlipX(false).setTint(0xffffff).setAlpha(1);
  Render.setShine(sprite, false, creature.id);
  return true;
};

// A reusable crop animation needs no additional frames in the source sheet.
Render.applyEmergence = function (sprite, creature, now) {
  sprite.setCrop();
  if (!(creature._emergeUntil > now)) return;
  const progress = Math.max(0, Math.min(1,
    (now - creature._emergeT0) / (creature._emergeUntil - creature._emergeT0)));
  const height = sprite.frame.realHeight, width = sprite.frame.realWidth;
  sprite.setCrop(0, 0, width, Math.max(1, height * progress));
  sprite.y += height * sprite.scaleY * (1 - progress);
};

// A fine dashed vector over ground, below buildings, objects, lighting and fog.
Render.drawChestTrails = function drawChestTrails(scene) {
  let g = scene._chestTrailGfx;
  g?.clear();
  if (typeof Starter === 'undefined' || !scene.cobbleContainer) return;
  const paths = Starter.trailPaths(scene, Date.now());
  if (!paths.length) return;
  if (!g) { g = scene._chestTrailGfx = scene.add.graphics(); scene.cobbleContainer.add(g); }
  const style = Starter.TRAIL_STYLE, player = playerWorldM(scene);
  g.lineStyle(style.width, style.colour, style.alpha);
  for (const path of paths) {
    const radius = Math.max(0, Math.hypot(player.x - path.target.x, player.y - path.target.y)
      + scene.cellM * style.behindCells);
    const radiusSquared = radius * radius;
    let along = 0;
    g.beginPath();
    for (let i = 1; i < path.points.length; i++) {
      const a = worldMetersToScreen(scene, path.points[i - 1].x, path.points[i - 1].y);
      const b = worldMetersToScreen(scene, path.points[i].x, path.points[i].y);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (!length) continue;
      const visible = Starter.trailSegmentRange(path.points[i - 1], path.points[i], path.target, radiusSquared);
      // Keep dash phase measured from the original route origin, including
      // hidden segments. Clipping moves every frame without rebuilding routes.
      if (!visible) { along += length; continue; }
      let at = visible[0] * length;
      const end = visible[1] * length;
      while (at < end) {
        const phase = (along + at) % (style.dash + style.gap), ink = phase < style.dash;
        const span = Math.min(end - at, (ink ? style.dash : style.dash + style.gap) - phase);
        if (ink) {
          g.moveTo(a.x + (b.x - a.x) * at / length, a.y + (b.y - a.y) * at / length);
          g.lineTo(a.x + (b.x - a.x) * (at + span) / length, a.y + (b.y - a.y) * (at + span) / length);
        }
        at += span;
        if (span < 1e-8) at += 1e-7;
      }
      along += length;
    }
    g.strokePath();
  }
};

// Saved webs occupy exactly their target square; the travelling strand uses
// its fixed launch point, so a moving spider cannot drag an airborne shot.
// Both layers are reused and cleared every frame, including depth changes.
Render.drawSpiderWebs = function drawSpiderWebs(scene) {
  scene._spiderWebGfx?.clear();
  scene._spiderWebShotGfx?.clear();
  if (typeof SpiderWebs === 'undefined' || !scene.cobbleContainer) return;
  const { webs, shots } = SpiderWebs.lists(scene);
  const half = CELL_PX / 2;
  const left = scene.viewLeft, top = scene.viewTop;
  const right = left + scene.viewSize, bottom = top + scene.viewSize;
  // Square-bound radial anchors, clockwise from the north-west corner.
  const anchors = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
  for (const web of webs) {
    const at = worldMetersToScreen(scene, web.x, web.y);
    if (at.x + half < left || at.y + half < top || at.x - half > right || at.y - half > bottom) continue;
    if (Render.coverHidden(scene, web, true)) continue;
    if (!scene._spiderWebGfx) {
      scene._spiderWebGfx = scene.add.graphics();
      scene.cobbleContainer.add(scene._spiderWebGfx);
    }
    const g = scene._spiderWebGfx;
    g.fillStyle(0xe0e8ef, 0.1);
    g.fillRect(at.x - half, at.y - half, CELL_PX, CELL_PX);
    // Inset by half a stroke so no silk bleeds into neighbouring cells.
    const radius = half - 1;
    g.lineStyle(1, 0xe5edf4, 0.8);
    g.beginPath();
    for (const [ax, ay] of anchors) {
      g.moveTo(at.x, at.y);
      g.lineTo(at.x + ax * radius, at.y + ay * radius);
    }
    g.strokePath();
    g.lineStyle(1, 0xd3e3ee, 0.65);
    for (const fraction of [0.28, 0.56, 0.84, 1]) {
      g.beginPath();
      for (let i = 0; i <= anchors.length; i++) {
        const a = anchors[i % anchors.length];
        const x = at.x + a[0] * radius * fraction;
        const y = at.y + a[1] * radius * fraction;
        if (!i) { g.moveTo(x, y); continue; }
        const prev = anchors[i - 1];
        // A slight inward sag makes the rings read as silk, not a grid.
        g.lineTo(at.x + (prev[0] + a[0]) * radius * fraction * 0.44,
          at.y + (prev[1] + a[1]) * radius * fraction * 0.44);
        g.lineTo(x, y);
      }
      g.strokePath();
    }
    g.fillStyle(0xf6f8ff, 0.85);
    g.fillCircle(at.x, at.y, 1.5);
  }
  if (!scene.boltContainer) return;
  for (const shot of shots) {
    const from = worldMetersToScreen(scene, shot.fromX, shot.fromY);
    const tip = worldMetersToScreen(scene, shot.x, shot.y);
    if (Math.max(from.x, tip.x) < left || Math.max(from.y, tip.y) < top
      || Math.min(from.x, tip.x) > right || Math.min(from.y, tip.y) > bottom) continue;
    if (Render.coverHidden(scene, shot)) continue;
    if (!scene._spiderWebShotGfx) {
      scene._spiderWebShotGfx = scene.add.graphics();
      scene.boltContainer.add(scene._spiderWebShotGfx);
    }
    const g = scene._spiderWebShotGfx;
    g.lineStyle(3, 0x526678, 0.5);
    g.lineBetween(from.x, from.y, tip.x, tip.y);
    g.lineStyle(1, 0xf1f6ff, 0.95);
    g.lineBetween(from.x, from.y, tip.x, tip.y);
    g.fillStyle(0xf1f6ff, 1);
    g.fillCircle(tip.x, tip.y, 2);
  }
};

// One retained group pass. The first offset scrolls an existing group before
// the cache check; the second seats a group that begin() may have just created.
// A retained cave pass also refreshes its underground visibility immediately.
Render.prismGroupPass = function (scene, source, keyField, key, offsetX, offsetY, paint, updateRetained = false) {
  WallPerspective.offset(scene, source, offsetX, offsetY);
  if (scene[keyField] === key && scene._wallPerspective?.[source]) {
    if (updateRetained) WallPerspective.update(scene);
    return false;
  }
  const group = WallPerspective.begin(scene, source);
  WallPerspective.offset(scene, source, offsetX, offsetY);
  paint(group);
  scene[keyField] = key;
  WallPerspective.finish(scene, source);
  return true;
};

// Full-cell rock masses share the retained wall renderer and actor depth sort.
// A depth-specific group keeps underground art separate from surface architecture.
Render.drawCaveWalls = function (scene, cells, offsetX = 0, offsetY = 0) {
  if (typeof WallPerspective === 'undefined') return;
  if (!cells.length || scene.depth <= 0 || typeof FloorWallMaterials === 'undefined') {
    WallPerspective.clear(scene, 'cave'); scene._caveWallKey = null; return;
  }
  const key = scene.depth + ':' + cells.map(p => [p.ax, p.ay, p.x, p.y, p.mask, p.diagonalMask].join(',')).join(';');
  Render.prismGroupPass(scene, 'cave', '_caveWallKey', key, offsetX, offsetY, (group) => {
    group.renderDepth = scene.depth; group.perWall = true;
    group.atlas = FloorWallMaterials.prepare(scene, scene.depth);
    for (const cell of cells) {
      const { x, y, ax, ay, mask, diagonalMask } = cell;
      const points = [{ x, y }, { x: x + CELL_PX, y },
        { x: x + CELL_PX, y: y + CELL_PX }, { x, y: y + CELL_PX }];
      const variant = FloorWallMaterials.variant(scene.depth, ax, ay);
      WallPerspective.prism(scene, 'cave', points, 0, FloorWallMaterials.height,
        { face: 0x302a24, top: 0x625646, dark: 0x151310 }, null, true,
        { materialFaces: FloorWallMaterials.geometry(points, mask, variant, scene.depth, diagonalMask) });
    }
  }, true);
};

// The street-variant row whose influence footprint holds this cell, or null.
// Its recorded variant codes already settle overlapping roads, so drawing never
// repeats spatial ownership searches. `includeRoad` also admits minor road
// cells so their cobble gaps show the variant's ground.
Render.roadInfluenceVariant = function roadInfluenceVariant(entry, ix, iy, includeRoad = false) {
  const N = entry?.cellsPerEdge, i = iy * N + ix;
  if (!entry?.grid || entry.depth > 0 || !(N > 0) || ix < 0 || iy < 0 || ix >= N || iy >= N
      || WorldGen.variantOwnerAt(entry, i) !== 'road') return null;
  const terrain = entry.grid[i];
  if (!(WorldGen.isWalkable(terrain) || includeRoad && terrain === WorldGen.T.ROAD) || WorldGen.isBuildingTerrain(terrain)
      || terrain === WorldGen.T.PIER || terrain === WorldGen.T.ROAD_MD || terrain === WorldGen.T.ROAD_LG) return null;
  const code = (entry.streetAreaVariants || entry.streetArea?.variants)?.[i];
  return (typeof StreetVariants !== 'undefined' && StreetVariants.variantByCode(code)) || null;
};
// A variant row's `groundFamily` redraws its influence ground with that
// GroundMaterials family (and its transitions). Render-only, like
// zoneGroundTexture: terrain, flora, spawns and tilling keep the source cell.
// There is no per-cell colour wash: a square overlay has no transition, so
// a variant's ground identity is its terrain or this family, never a tint.
Render.roadInfluenceGroundFamily = function roadInfluenceGroundFamily(entry, ix, iy) {
  const family = Render.roadInfluenceVariant(entry, ix, iy, true)?.groundFamily;
  return family ? GroundMaterials.families.findIndex(row => row.id === family) : -1;
};

// Field-testing overlay: cached nearest-road ownership, sampled only for the
// visible cell ring. This never changes generated ground, claims or spawns.
const _variantTintOwners = new WeakMap();
Render.variantTintColor = function variantTintColor(entry, ix, iy) {
  const N=entry?.cellsPerEdge, i=iy*N+ix;
  if (!entry?.grid || entry.depth > 0 || !(N>0) || ix<0 || iy<0 || ix>=N || iy>=N) return null;
  if (entry.variantDiscarded?.[i]) return null;
  const winner=WorldGen.variantOwnerAt(entry,i);
  if (winner==='home' || winner==='cave') return null;
  if (winner==='zone') {
    const anchor=WorldGen.zoneAnchorAt(entry,i);
    const row=anchor && typeof ZoneVariants!=='undefined' && ZoneVariants.pick(anchor);
    if (!row) return null;
    const materials=Object.entries(row.background?.materialDensity || {}).sort((a,b)=>b[1]-a[1]);
    const color=ZoneVariants.materials[materials[0]?.[0]]?.color || row.lampGlow;
    return /^#[0-9a-f]{6}$/i.test(color || '') ? parseInt(color.slice(1),16) : null;
  }
  const index=entry.streetIndex;
  if (!index || typeof StreetVariants==='undefined') return null;
  let cached=_variantTintOwners.get(index);
  if (!cached || cached.N!==N || cached.lines!==index.lines || cached.dressingLines!==index.dressingLines) {
    cached={N,lines:index.lines,dressingLines:index.dressingLines,owner:StreetVariants.variantOwner(index,N)};
    _variantTintOwners.set(index,cached);
  }
  const variant=cached.owner(ix,iy);
  return typeof RoadOverlay!=='undefined' ? RoadOverlay.primaryColor(variant) : null;
};
Render.setVariantTint = function setVariantTint(scene, enabled) {
  scene.debugVariantTint=!!enabled;
  try { localStorage.setItem('terracart.debugVariantTint',enabled?'1':'0'); } catch (_) {}
  const button=typeof document!=='undefined' && document.getElementById?.('debug-variant-tint');
  if (button) {
    button.textContent=`Variant ground tint: ${enabled?'on':'off'}`;
    button.setAttribute('aria-pressed',String(!!enabled));
  }
  if (!enabled) scene._variantTintGfx?.clear().setVisible(false);
};
Render.beginVariantTint = function beginVariantTint(scene) {
  scene._variantTintGfx?.clear();
  if (!scene.debugVariantTint || scene.depth!==0) {
    scene._variantTintGfx?.setVisible(false);return null;
  }
  if (!scene._variantTintGfx) {
    scene._variantTintGfx=scene.add.graphics();
    scene.cobbleContainer.add(scene._variantTintGfx);
  }
  scene._variantTintGfx.setVisible(true);
  return scene._variantTintGfx;
};

// Treasure ink shares the trail's ground overlay: cellGfx sits underneath
// opaque terrain textures, which would paint over even discovered X marks.
Render.drawTreasureMarks = function drawTreasureMarks(scene) {
  let g = scene._treasureMarkGfx;
  if (!g) {
    g = scene._treasureMarkGfx = scene.add.graphics();
    scene.cobbleContainer.add(g);
  }
  g.clear();
  // Treasure marks — subtle X on the ground (unfound only). Drawn from the
  // camera anchor (they're marks on the ground, so they slide with a peek);
  // the 3×3 tile scan below stays on the PLAYER's tile, which covers the
  // peeked window many times over (a tile is hundreds of cells wide).
  const _anchor = viewAnchorWorldM(scene);
  const pWorldX = _anchor.x;
  const pWorldY = _anchor.y;
  const halfM = (VIEW_CELLS / 2 + 1) * scene.cellM;
  const found = setOf(scene.save.foundTreasures);
  // Dark earth on the surface; pale scratched stone underground, where the
  // floor (0x2a2622) is darker than the surface ink and would swallow it.
  const underground = (scene.depth || 0) > 0;
  const plainX = () => underground ? g.lineStyle(2, 0xc9b48a, 0.6) : g.lineStyle(2, 0x2a1d10, 0.55);
  plainX();
  const trailEnds = new Set(!underground && typeof Starter !== 'undefined'
    ? Starter.trailPaths(scene, Date.now()).map(p => p.id) : []);
  const drawX = (tr) => {
    if (!treasureExposed(tr, scene) || found.has(tr.id)) return;
    const dx = tr.x - pWorldX, dy = tr.y - pWorldY;
    if (!inViewBox(dx, dy, halfM)) return;
    // After the view box: a cover ray is the costly test (re-traced per step).
    if (Render.coverHidden(scene, tr, true)) return;
    // Buried until the feet stand beside it (HiddenObjects.tick), unless a
    // treasure trail leads to it.
    if (HiddenObjects.treasureHidden(scene.save, tr) && !trailEnds.has(tr.id)) return;
    const { x: cx, y: cy } = deltaMToScreen(scene, dx, dy);
    // 15% smaller than the old 6px; X is symmetric so the centroid (cx,cy) is unchanged.
    // A GREAT X (loot.js GREAT_X) is thick and dark red.
    const great = isGreatX(tr);
    const s = great ? GREAT_X.halfSize : 5.1;
    if (great) g.lineStyle(GREAT_X.width, underground ? GREAT_X.caveColor : GREAT_X.color, GREAT_X.alpha);
    g.lineBetween(Math.round(cx - s), Math.round(cy - s), Math.round(cx + s), Math.round(cy + s));
    g.lineBetween(Math.round(cx + s), Math.round(cy - s), Math.round(cx - s), Math.round(cy + s));
    if (great) plainX();
  };
  // Treasure marks — only check the player's 3×3 tile neighbourhood. drawX
  // already culls by viewport, but iterating all cached tiles every frame
  // gets expensive once a session has visited many tiles.
  {
    const tpc = scene.playerToWorldCell();
    forEachLoadedTile(tpc.tx, tpc.ty, (entry) => {
      drawX(entry.treasure);
      if (entry.parkingTreasures) for (const tr of entry.parkingTreasures) drawX(tr);
      if (entry.extraTreasures) for (const tr of entry.extraTreasures) drawX(tr);
    });
  }
};

Render.drawCells = function drawCells(scene) {
  const variantTint=Render.beginVariantTint(scene);
  Render.drawChestTrails(scene);
  Render.drawSpiderWebs(scene);
  const g = scene.cellGfx;
  g.clear();
  scene._groundFireGfx?.clear();
  scene._fishedRippleGfx?.clear();
  const fireNow = Date.now();
  scene._slimeTrailGfx?.clear();
  for (const patch of Object.values(scene.save.slimeTrails || {})) {
    if (patch.depth !== (scene.depth || 0) || patch.expiresAt <= fireNow) continue;
    const at = worldMetersToScreen(scene, patch.x, patch.y);
    const radius = patch.radius / scene.cellM * CELL_PX;
    if (!scene._slimeTrailGfx) {
      scene._slimeTrailGfx = scene.add.graphics();
      scene.cobbleContainer.add(scene._slimeTrailGfx);
    }
    const fade = Math.min(1, (patch.expiresAt - fireNow) / 10000);
    scene._slimeTrailGfx.fillStyle(0xd6a523, 0.65 * fade);
    scene._slimeTrailGfx.fillCircle(at.x, at.y, radius);
    scene._slimeTrailGfx.fillStyle(0xffe071, 0.5 * fade);
    scene._slimeTrailGfx.fillCircle(at.x - radius * 0.2, at.y - radius * 0.2, radius * 0.4);
  }
  // One read per pass — every building-art decision below asks it, and a
  // toggle flipping mid-pass would draw half a building.
  const POLY = polyBuildings();
  const skyLevel = scene.depth === WorldGen.SKY_DEPTH;
  // Retain footprint geometry between compass updates; only its vertical
  // projection changes as the view turns. Clear even when leaving the surface.
  const perspectiveWalls = typeof WallPerspective !== 'undefined'
    && scene.depth === 0 && WallPerspective.active(scene);
  if (!perspectiveWalls) {
    if (typeof WallPerspective !== 'undefined') WallPerspective.clear(scene, 'tiled');
    scene._tiledWallFrame = null;
  }
  scene._uprightPieces = [];
  scene._rampartPoolUsed = 0;
  for (const piece of scene._rampartPool || []) piece.clear().setVisible(false);
  const gb = scene.rampartBackGfx || g; // flat building trim and claim wash
  if (gb !== g) gb.clear();
  const half = (VIEW_CELLS - 1) / 2;
  // One clock read per pass for the animated biome textures (water) — every
  // cell must sample the same instant or a pass could straddle a phase step.
  const texNow = (typeof performance !== 'undefined') ? performance.now() : Date.now();
  // The drawn window hangs off the CAMERA ANCHOR, not the body — a peek drag
  // moves this and the whole 11×11 pass paints a different patch of ground for
  // the same cost (see coords.js viewAnchorCell).
  const pc = viewAnchorCell(scene);
  const fracX = pc.cx - Math.floor(pc.cx);
  const fracY = pc.cy - Math.floor(pc.cy);
  scene.terrainCache?.begin(Math.round(scene.viewCenterX - fracX * CELL_PX),
    Math.round(scene.viewCenterY - fracY * CELL_PX));
  // The anchor's absolute cell (coords.js encoding). All per-cell state
  // lookups (tilled, watered) must derive from this same basis or they'll
  // drift relative to the rendered cell positions — and every slot's own cell
  // is resolved once, in the ring pass below (a row band across a tile-row
  // seam can sit on a different grid: coords.js viewBand).
  const { cellIX: baseCellIX, cellIY: baseCellIY } = viewAnchorAbsCell(scene, pc);
  // The tilled-cell loop matches visible cells against nearby crops for
  // watering tint and orphaned-soil self-heal. Query a margin around the
  // camera once; the per-cell tolerance checks below remain unchanged.
  const _plantedNear = [];
  {
    const _a = viewAnchorWorldM(scene);
    const _pcx = _a.x;
    const _pcy = _a.y;
    const _spanM = (VIEW_CELLS / 2 + 2) * scene.cellM;
    const cropWork = Crops.forEachInBox(scene.save, scene.depth ?? 0,
      _pcx - _spanM, _pcy - _spanM, _pcx + _spanM, _pcy + _spanM,
      pp => _plantedNear.push(pp));
    window.__boot?.count?.('crop candidates', cropWork.candidates);
    window.__boot?.count?.('crop index rebuild entries', cropWork.rebuiltEntries);
  }
  // Crossing key is shared by atmosphere, fog and profiling. Native atlas
  // masks own biome seams; no separate border graphics layer remains.
  // A row band on a different grid has its own column phase (viewBand), and
  // it can step on a band-cell crossing that isn't an anchor-cell crossing —
  // so the band layout is part of the key. '' on every uniform view.
  const _bandKey = viewBandKey(scene, pc, baseCellIY, half);
  const borderDirty = baseCellIX !== scene._lastBorderIX || baseCellIY !== scene._lastBorderIY
    || _bandKey !== scene._lastBorderBands;
  if (borderDirty) {
    scene._lastBorderIX = baseCellIX; scene._lastBorderIY = baseCellIY;
    scene._lastBorderBands = _bandKey;
  }
  // Stamped for the profiler: app.js's drawCells/update wrappers read this
  // to label a crossing frame's cost separately from steady-state frames
  // (see the 'update @crossing' / 'drawCells @crossing' ticks). Plain
  // assignment, no allocation — cheap even when nobody's measuring.
  scene._boot_crossing = borderDirty;
  let cobbleIdx = 0;
  let noiseIdx = 0;
  let letterIdx = 0;
  const roadLabelBounds = [];
  // PIER (terrain code 23) — wooden walkway over water (OSM transportation:pier).
  // The only thing left on the cobblePool (road/path stones are gone, see T_PATH).
  // The pool keeps its name because the layer order is pinned on it
  // (tools/layer_audit.js). 'pier' is assets/Objects/Approved/pier.png, 8×14 of
  // 16×16 frames; frame 20 is an interior tile of the opaque plank-deck band, so
  // it tiles edge-to-edge in either direction (frame 33 had baked-in water and
  // support legs). Pier cells are NOT roads and NOT paths.
  const PIER = 23;
  const PIER_FRAME = 20;
  // Pre-compute a ring of cell types (VIEW_CELLS+4) — that's the visible 11×11
  // PLUS a 1-cell halo of pre-rendered cells (so the player never sees a black
  // gap at the viewport edge mid-step) PLUS another 1-cell halo for transition
  // masks to read neighbouring materials.
  const RING = VIEW_CELLS + 4;
  if (!_ringTypes || _ringTypes.length !== RING * RING) {
    _ringTypes  = new Int8Array(RING * RING);
    // Parallel ring of building ownership. 0 = no building; otherwise
    // (tileSalt<<16)|localId, where localId is the per-tile owner from worldgen
    // and tileSalt distinguishes tiles so two buildings that happen to share a
    // local id in different tiles never read as "the same building".
    _ringOwners = new Int32Array(RING * RING);
    _ringVeil   = new Float32Array(RING * RING);
    // Parallel ring of "this building cell belongs to somebody else". 1 =
    // unclaimed, and gets the dark-green wash below.
    _ringUnclaimed = new Uint8Array(RING * RING);
    _ringGroundColor = new Int32Array(RING * RING);
    _ringSyntheticBuilding = new Uint8Array(RING * RING);
    _ringAX = new Int32Array(RING * RING);
    _ringAY = new Int32Array(RING * RING);
    _ringTX = new Int32Array(RING * RING);
    _ringTY = new Int32Array(RING * RING);
    _ringIX = new Int32Array(RING * RING);
    _ringIY = new Int32Array(RING * RING);
    _ringPhase = new Float32Array(RING);
  }
  const types  = _ringTypes;
  const owners = _ringOwners;
  const unclaimed = _ringUnclaimed;
  // Per-frame memo of ownerKey -> claimed, so a 30-cell footprint asks the save
  // once instead of 30 times. Cleared each frame because a claim can land
  // mid-session (restoring a wreck, unsealing a fort, taking a castle).
  const _claimMemo = new Map();
  const _claimedKey = (k) => {
    if (!k) return true;                       // no key = nothing to own
    let v = _claimMemo.get(k);
    if (v === undefined) {
      v = scene.isClaimedKey ? scene.isClaimedKey(k) : true;
      _claimMemo.set(k, v);
    }
    return v;
  };
  // A tile is ~222 cells on a side, so this 15x15 ring falls inside at most a
  // 2x2 block of tiles and, scanning row-major, long runs of consecutive cells
  // resolve to the same one. Hold the last tile (and its salt, which depends
  // only on the tile) instead of rebuilding a `Z/tx/ty` key string and hitting
  // the Map for all 225 cells on every frame.
  let mTx = NaN, mTy = NaN, mEntry = null, mSalt = 0, mVeil = 0;
  for (let r = 0; r < RING; r++) {
    // The row: its absolute cellIY, its band (column shift + phase), and its
    // tile row / local row / grid size, resolved once for the whole row.
    const aY = baseCellIY + (r - 2 - half);
    const band = viewBand(scene, pc, aY);
    _ringPhase[r] = band.phaseX;
    const rowT = absCellToTile(scene, baseCellIX + band.dX, aY, _ringScratch);
    const ty2 = rowT.ty, iy2 = rowT.iy, N = rowT.n;
    const colShift = absColShift(scene, ty2);
    for (let c = 0; c < RING; c++) {
      const aX = baseCellIX + (c - 2 - half) + band.dX;
      // Integer division of the row-local column — no FP at a tile seam, so
      // never ix==N (out-of-bounds → silent grass fallback).
      const lx = aX - colShift;
      const tx2 = Math.floor(lx / N);
      const ix2 = lx - tx2 * N;
      const si = r * RING + c;
      _ringAX[si] = aX; _ringAY[si] = aY;
      _ringTX[si] = tx2; _ringTY[si] = ty2; _ringIX[si] = ix2; _ringIY[si] = iy2;
      if (tx2 !== mTx || ty2 !== mTy) {
        mTx = tx2; mTy = ty2;
        mEntry = WorldGen.tileCache.get(WorldGen.tileKey(tx2, ty2));
        mSalt = (((tx2 * 73856093) ^ (ty2 * 19349663)) & 0x7fff);
        // Unmapped veil, per tile: 1 while the tile's grid isn't in hand, then
        // a fade the first time the renderer sees it loaded. The stamp lives
        // on the cache entry, so a tile reveals once and stays revealed.
        if (mEntry && mEntry.grid) {
          if (!mEntry._mappedAtMs) mEntry._mappedAtMs = texNow;
          mVeil = Math.max(0, 1 - (texNow - mEntry._mappedAtMs) / UNMAPPED_REVEAL_MS);
        } else {
          mVeil = 1;
        }
      }
      const e2 = mEntry;
      // A cell with no loaded tile renders as UNMAPPED fog (not fake grass —
      // that's the tile-loading indicator; see the _ringVeil comment above).
      types[r * RING + c] = (e2 && e2.grid) ? (e2.grid[iy2 * N + ix2] || 0) : UNMAPPED_T;
      _ringGroundColor[si] = Render.undergroundGroundColor(e2, ix2, iy2, types[si])
        ?? (typeof selectedZoneGroundColor === 'function'
          ? selectedZoneGroundColor(e2, iy2 * N + ix2, types[si]) : null)
        ?? (typeof zoneGroundColor === 'function'
          ? (zoneGroundColor(e2, ix2, iy2, types[si], tx2, ty2) ?? -1) : -1);
      _ringSyntheticBuilding[si] = e2?.syntheticBuildingCells?.[iy2 * N + ix2] || 0;
      _ringVeil[r * RING + c] = mVeil;
      const ol = (e2 && e2.owners) ? (e2.owners[iy2 * N + ix2] || 0) : 0;
      owners[r * RING + c] = ol ? ((mSalt << 16) | ol) : 0;
      unclaimed[r * RING + c] =
        (ol && e2.ownerKeys && !_claimedKey(e2.ownerKeys[ol])) ? 1 : 0;
    }
  }
  const T = (c, r) => types[(r + 2) * RING + (c + 2)];   // c,r in -1..VIEW_CELLS (rendered range), -2..VIEW_CELLS+1 reads still valid for halo
  // The absolute cell in slot (c, r) — same indexing as T.
  const AX = (c, r) => _ringAX[(r + 2) * RING + (c + 2)];
  const AY = (c, r) => _ringAY[(r + 2) * RING + (c + 2)];
  const PHASE = (r) => _ringPhase[r + 2];
  // Atmosphere: re-sample the dominant biome on cell crossings only (borderDirty
  // is exactly that signal), then ease toward it every frame.
  const atmos = updateAtmos(scene, types, RING, borderDirty);
  const OWN = (c, r) => owners[(r + 2) * RING + (c + 2)];
  const UNCLAIMED = (c, r) => unclaimed[(r + 2) * RING + (c + 2)] === 1;
  const castleKeys = new Map();
  const castleOwner = (c, r) => {
    const owner = OWN(c, r);
    if (castleKeys.has(owner)) return castleKeys.get(owner);
    const i = (r + 2) * RING + (c + 2);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(_ringTX[i], _ringTY[i]));
    const n = rowCells(scene, _ringTY[i]);
    const local = entry?.owners?.[_ringIY[i] * n + _ringIX[i]];
    const key = entry?.ownerKeys?.[local];
    castleKeys.set(owner, key);
    return key;
  };
  // Structural courts retain their own shaded base beneath floor art.
  const baseColor = (type, fallback = GRASS_FALLBACK_COLOR) => Render.groundBaseColor(type, COLORS[type] ?? fallback);
  const groundColor = (colour, c, r) => {
    const accent = _ringGroundColor[(r + 2) * RING + (c + 2)];
    return accent >= 0 ? accent : colour;
  };
  const courtShaded = (t, colour, c, r) =>
    t === 32 && !scene.depth && typeof MountainEdges !== 'undefined'
      ? baseColor(MountainEdges.groundType(types, RING, (r + 2) * RING + c + 2), colour) :
    t === 12 ? buildingBackgroundMaterial(CastleStyles.get(castleOwner(c, r), !UNCLAIMED(c, r))).floor :
    UNCLAIMED(c, r) && typeof UNCLAIMED_BUILDING_BASE !== 'undefined' && UNCLAIMED_BUILDING_BASE.floors[t] != null
      ? buildingBackgroundColor(unclaimedMaterialColor(unclaimedShade(UNCLAIMED_BUILDING_BASE.floors[t])))
      : t === 9 || t === 11 ? buildingBackgroundColor(colour) : groundColor(colour, c, r);
  // Generated civic blocks have no source polygon. Keep their exact-cell
  // floor and walls while mapped buildings inherit the surrounding ground.
  const polygonBuilding = (c, r) => POLY
    && !_ringSyntheticBuilding[(r + 2) * RING + (c + 2)];
  // Native atlas transitions use the same generated ring and geographic
  // row bands as every other terrain pass; no authored fixture or grid rewrite.
  const transitionsActive = typeof TerrainTransitions !== 'undefined'
    && scene._terrainTransitionsReady && !scene.depth && !skyLevel;
  let transitionMaterials = null;
  if (transitionsActive) {
    transitionMaterials = scene._terrainMaterialRing;
    if (!transitionMaterials || transitionMaterials.length !== types.length) transitionMaterials = scene._terrainMaterialRing = new Int8Array(types.length);
    transitionMaterials.fill(-1);
    scene._terrainTransitionAudit = {drawnCells:0, materials:{}};
    for (let r = -2; r <= VIEW_CELLS + 1; r++) for (let c = -2; c <= VIEW_CELLS + 1; c++) {
      const i = (r + 2) * RING + c + 2;
      const entry = WorldGen.tileCache.get(WorldGen.tileKey(_ringTX[i], _ringTY[i]));
      let t = types[i];
      // A player's stone fence wears rock ground, with transitions like any rock.
      if (scene.placedRockSet?.has(cellKeyFromAbsCell(AX(c,r), AY(c,r)))) t = 10;
      if (t === 32 && typeof MountainEdges !== 'undefined') t = MountainEdges.groundType(types, RING, i);
      // Source ground and selected Nexus textures share one transition atlas.
      // Keep authored accent-only fills and synthetic floors.
      if (!entry?.grid) continue;
      const textureKey = zoneGroundTexture(entry, _ringIY[i] * entry.cellsPerEdge + _ringIX[i], t);
      const roadGround = textureKey ? -1 : Render.roadInfluenceGroundFamily(entry, _ringIX[i], _ringIY[i]);
      if (roadGround >= 0) { transitionMaterials[i] = roadGround; continue; }
      const tintedNative = t === WorldGen.T.CHURCHYARD || t === WorldGen.T.TAR_YARD;
      if (!textureKey && !tintedNative && _ringGroundColor[i] >= 0) continue;
      if (isRoadType(t) || t === T_PATH) t = Render.roadBackdropType(scene, t, AX(c,r), AY(c,r));
      else if (isBuildingType(t)) {
        if (!polygonBuilding(c,r)) continue;
        t = scene.neighborNonRoadType(AX(c,r), AY(c,r));
      }
      if (t != null) transitionMaterials[i] = TerrainTransitions.materialForGround(t, textureKey, AX(c,r), AY(c,r));
    }
  }
  const VEIL = (c, r) => _ringVeil[(r + 2) * RING + (c + 2)];
  _fadeRects.length = 0;
  // Render a 1-cell halo beyond the visible VIEW_CELLS×VIEW_CELLS so the player
  // never sees a black bar at the viewport edge while sliding between cells.
  // The mask clips the halo to the visible viewport.
  for (let row = -1; row <= VIEW_CELLS; row++) {
    for (let col = -1; col <= VIEW_CELLS; col++) {
      const ox = col - half;
      const oy = row - half;
      // Per-cell state override: placed rockfruit rocks render as ROCK (10),
      // broken natural rocks revert to GRASS (0). cellKey here matches the
      // tile-pixel basis used for tilled / planted state.
      const _absIX = AX(col, row);
      const _absIY = AY(col, row);
      const _cellKey = cellKeyFromAbsCell(_absIX, _absIY);
      let type = T(col, row);
      if (scene.placedRockSet && scene.placedRockSet.has(_cellKey)) type = 10;
      // Broken natural rocks keep type 10 so the cell still reads as rock terrain;
      // the dimmed mineralrock sprite alone signals "spent" (reverting to grass
      // flashed a green tile under the dim rock).
      // For ROAD cells, inherit the color of the nearest non-road neighbor so the road
      // band sits on top of the surrounding zone (residential/grass/etc) instead of a hard gray strip.
      let color = baseColor(type);
      // Player-placed rock has its own material, even inside a tinted grove.
      if (type === T(col, row)) color = groundColor(color, col, row);
      // An unclaimed castle's COURT is shaded with its stone. The paving
      // overlay baked over this fill (drawCastleFloorTex) is pure alpha, so
      // recolouring the fill recolours the paving with it — no second texture
      // family, and the floor can't end up lit under shaded walls.
      color = courtShaded(type, color, col, row);
      // In POLYGONAL mode a building cell is not a floor — the floor is drawn
      // from the source ring by building_overlay.js — so the cell paints as
      // the GROUND the building stands on, exactly the way a road cell
      // inherits the zone it crosses. Same helper, one sample: the mode of the
      // surrounding non-road, non-building cells. `polyGround` carries the
      // inherited TYPE down to the texture pass below so the cell wears that
      // zone's material too; -1 = paint normally. When nothing but building
      // sits within the sample (deep inside a big footprint) it stays -1 and
      // the tier colour shows through — which is under the polygon anyway.
      let polyGround = -1;
      if (type === 32 && !scene.depth && typeof MountainEdges !== 'undefined') {
        polyGround = MountainEdges.groundType(types, RING, (row + 2) * RING + col + 2);
        color = baseColor(polyGround, color);
      }
      const polyB = polygonBuilding(col, row) && isBuildingType(type);
      if (isRoadType(type) || type === T_PATH || polyB) {
        const wcx = _absIX, wcy = _absIY;
        if (polyB) {
          const nt = scene.neighborNonRoadType ? scene.neighborNonRoadType(wcx, wcy) : null;
          if (nt != null) { polyGround = nt; color = baseColor(nt, color); }
        } else {
          polyGround = Render.roadBackdropType(scene, type, wcx, wcy);
          color = baseColor(polyGround, color);
        }
      }
      const { x: sx, y: sy } = cellScreenXY(scene, ox, oy, fracX, fracY, PHASE(row));
      if (variantTint) {
        const slot=(row+2)*RING+col+2;
        const entry=WorldGen.tileCache.get(WorldGen.tileKey(_ringTX[slot],_ringTY[slot]));
        const tint=Render.variantTintColor(entry,_ringIX[slot],_ringIY[slot]);
        if (tint!=null) {
          variantTint.fillStyle(tint,.42);
          variantTint.fillRect(sx,sy,CELL_PX,CELL_PX);
        }
      }


      // Resolve only the cells in view; the permanent burn ledger can grow
      // indefinitely without increasing the cost of a frame.
      const fire = typeof GroundFire !== 'undefined'
        ? scene.save.groundFire?.[GroundFire.key(scene.depth ?? 0, _absIX, _absIY)] : null;
      if (fire) {
        if (!scene._groundFireGfx) {
          scene._groundFireGfx = scene.add.graphics();
          scene.cobbleContainer.add(scene._groundFireGfx);
        }
        const fg = scene._groundFireGfx;
        // Thin soot over the existing ground, with uneven dirt and ash.
        // Cell-seeded marks stay fixed while the camera moves or fire flickers.
        fg.fillStyle(0x302720, 0.10);
        fg.fillRect(sx, sy, CELL_PX, CELL_PX);
        let sootSeed = (Math.imul(_absIX, 73856093) ^ Math.imul(_absIY, 19349663)) >>> 0;
        for (let n = 0; n < 18; n++) {
          sootSeed = (Math.imul(sootSeed, 1664525) + 1013904223) >>> 0;
          const fleck = n >= 9;
          const w = fleck ? 1 + (sootSeed & 1) : 4 + (sootSeed & 7);
          const h = fleck ? 1 + ((sootSeed >>> 3) & 1) : 2 + ((sootSeed >>> 3) & 3);
          const x = (sootSeed >>> 8) % (CELL_PX - w);
          const y = (sootSeed >>> 16) % (CELL_PX - h);
          fg.fillStyle(fleck ? 0x756957 : 0x29241e, fleck ? 0.24 : 0.14);
          fg.fillRect(sx + x, sy + y, w, h);
        }
        if (GroundFire.active(fire, fireNow)) {
          // Three tongues stay within their cell and flicker out of phase.
          // Flames rise up the SCREEN, not toward map north: this graphic
          // turns with the map under heading-up, so the tongues are laid out
          // along the turned screen's right (rx, ry) and up (ux, uy) about
          // the cell centre.
          const up = typeof HeadingUp !== 'undefined' ? HeadingUp.toWorldVec(scene, 0, -1) : { x: 0, y: -1 };
          const ux = up.x, uy = up.y, rx = -uy, ry = ux;
          const cx = sx + CELL_PX / 2, cy = sy + CELL_PX / 2;
          const at = (r, u) => [cx + rx * r + ux * u, cy + ry * r + uy * u];
          for (let n = 0; n < 3; n++) {
            const br = (n - 1) * 9, bu = -8 + (n % 2) * 4;   // the tongue's base
            const height = 12 + 4 * Math.sin(texNow / 120 + n * 2 + _absIX + _absIY);
            fg.fillStyle(0xed591a, 0.95);
            fg.fillTriangle(...at(br - 5, bu), ...at(br + 5, bu),
              ...at(br + Math.sin(texNow / 170 + n) * 3, bu + height));
            fg.fillStyle(0xffd45b, 1);
            fg.fillTriangle(...at(br - 2, bu), ...at(br + 2, bu), ...at(br, bu + height * 0.55));
          }
        }
      }

      // Mid-reveal cell: its tile just loaded, so the real terrain paints
      // below and the fog fades off it on the lighting layer (drawn there so
      // the veil covers borders / planks / noise, not just the base fill).
      {
        const veil = VEIL(col, row);
        if (veil > 0 && veil < 1) _fadeRects.push(sx, sy, veil);
      }

      // Native transition masks own surface contours. Special materials keep
      // an ordinary rectangular base beneath their independent texture owner.
      g.fillStyle(color, 1);
      g.fillRect(sx, sy, CELL_PX, CELL_PX);

      // (Building outlines are drawn in a second pass after every cell is
      // filled — drawing them inline gets overpainted by the next cell's
      // fillRect on the shared boundary, leaving missing segments.)

      // Tilled check — use the same tile-pixel basis as cell rendering.
      const absCellIX = _absIX;
      const absCellIY = _absIY;
      const _si = (row + 2) * RING + (col + 2);
      const tilledKey = cellKeyFromAbsCell(absCellIX, absCellIY);
      // Soil reconciliation belongs to tile loading and crop removal. Drawing
      // only reads the saved surface plots, even when looking underground.
      const isTilled = (scene.depth ?? 0) === 0 && scene.tilledSet && scene.tilledSet.has(tilledKey);
      let isWatered = false;
      if (isTilled) {
        const c = absCellCenterMeters(scene, absCellIX, absCellIY);
        for (const pp of _plantedNear) {
          if (pp.watered_t && Math.abs(pp.x - c.x) < 0.1 && Math.abs(pp.y - c.y) < 0.1) {
            isWatered = true; break;
          }
        }
      }

      // (No soil fill for a tilled cell: the `tilled_N` texture below is an
      // opaque, inset, rounded bed — see textures.js TILLED_INSET_PX — and the
      // terrain colour just painted is what shows in the ring around it.)

      // Base ground texture, replaced by stacked atlas masks where the shared
      // material ring provides a native transition.
      {
        const ns = Render.terrainSpriteAt(scene, noiseIdx++);
        const h = (absCellIX * 2246822519) ^ (absCellIY * 3266489917);
        const selected = transitionsActive
          ? TerrainTransitions.select(scene, transitionMaterials, RING, _si) : null;
        let texKey = selected?.key || null;
        let damageFrame = selected?.frame, terrainLayers = selected?.layers, rockOverlay;
        let fishingWater = type === WorldGen.T.WATER;
        if (!selected) {
          if (isTilled) {
            texKey = `tilled_${Math.abs(h) % TILLED_VARIANTS}`;
          } else {
            // Road/path colour and texture share one backdrop. Painting path
            // pebbles or an untextured road-coloured tile here leaves a second,
            // grid-aligned lane beside the continuous source-geometry paving.
            let baseType = type;
            // Roads and polygonal buildings wear the same
            // biome texture as their base fill, including beneath the paving.
            if (polyGround >= 0) baseType = polyGround;
            const spec = skyLevel ? null : BIOME_TEX[baseType];
            if (spec) {
              // Mixed before the modulo: the raw lattice hash's low bits are
              // the cell parity, which tiled every two-variant biome as a
              // checkerboard (TerrainTransitions.cellVariantHash).
              texKey = `biome${baseType}_${avalanche32(h) % spec.variants}`;
              // Animated biome (water/pier): pick the pre-baked phase frame from
              // the wall clock. The key is compared every frame anyway, so a
              // time-varying one costs a swap only when the phase turns — the
              // phases were rasterized once at startup (textures.js makeBiomeTextures).
              // All cells share the clock, so the water drifts as one body.
              if (spec.animPhases) {
                const p = Math.floor(texNow / spec.animMs) % spec.animPhases;
                if (p) texKey += `p${p}`;
              }
            }
          }
          if (!isTilled && scene.depth > 0 && typeof FloorWallMaterials !== 'undefined') {
            const entry = WorldGen.tileCache.get(WorldGen.tileKey(_ringTX[_si], _ringTY[_si]));
            const n = entry?.cellsPerEdge || rowCells(scene, _ringTY[_si]);
            const index = _ringIY[_si] * n + _ringIX[_si];
            texKey = FloorWallMaterials.groundTexture(entry, index, type, texNow) || texKey;
            fishingWater ||= FloorWallMaterials.isSewerChannel(entry, index, type);
          }
          if (!isTilled && scene._sandboxMode && typeof SandboxArt !== 'undefined') {
            const entry = WorldGen.tileCache.get(WorldGen.tileKey(_ringTX[_si], _ringTY[_si]));
            const n = entry?.cellsPerEdge || rowCells(scene, _ringTY[_si]);
            texKey = SandboxArt.groundTexture(entry, _ringIY[_si] * n + _ringIX[_si], type) || texKey;
          }
          if (texKey && !polygonBuilding(col, row) && !isTilled && type === 12) {
            const damaged = CastleStyles.damageTexture(scene, castleOwner(col, row), !UNCLAIMED(col, row));
            if (damaged) {
              texKey = damaged;
              damageFrame = CastleStyles.damageCellIndex(_ringIX[_si], _ringIY[_si]);
            }
          }
        }
        // A small, still double ripple marks the landed catch at the logical
        // cell centre, independent of the half-cell shoreline texture offset.
        if (fishingWater && scene.fishedSpotSet?.size && scene.fishedSpotSet.has(
          fishSpotId(_ringTX[_si], _ringTY[_si], _ringIX[_si], _ringIY[_si], scene.depth))) {
          if (!scene._fishedRippleGfx) {
            scene._fishedRippleGfx = scene.add.graphics();
            scene.cobbleContainer.add(scene._fishedRippleGfx);
          }
          const ripple = scene._fishedRippleGfx;
          const cx = Math.round(sx + CELL_PX / 2), cy = Math.round(sy + CELL_PX / 2);
          ripple.lineStyle(1, 0x233e49, 0.48).strokeEllipse(cx, cy, 15, 6);
          ripple.lineStyle(1, 0xb2d3d2, 0.47).strokeEllipse(cx, cy, 8, 3);
        }
        if (!scene.depth && !skyLevel && !isTilled && typeof MountainEdges !== 'undefined') {
          const rock = MountainEdges.select(types, RING, _si, AX(col, row), AY(col, row));
          if (rock) rockOverlay = rock;
        }
        if (texKey) {
          // Only on a swap: Phaser's setTexture re-derives frame, size and crop even for
          // the key a sprite already wears. setTexture resets the sprite's intrinsic
          // size; re-apply CELL_PX with it.
          if (damageFrame !== undefined) {
            if (setTextureIfDifferent(ns, texKey, damageFrame)) ns.setDisplaySize(CELL_PX, CELL_PX);
          } else if (setTextureIfDifferent(ns, texKey)) ns.setDisplaySize(CELL_PX, CELL_PX);
          // Dual-grid vertices are cell centres. Their native tile starts
          // halfway across this cell, unlike exact-cell floors and rock art.
          const groundOffset = selected ? CELL_PX / 2 : 0;
          const groundX = Math.round(sx + groundOffset), groundY = Math.round(sy + groundOffset);
          ns.setPosition(groundX, groundY)
            .setVisible(true);
          // Watered soil reads a shade darker (damp). The pad is an opaque
          // sprite now, so the tint goes on the sprite — a wash on the cell
          // graphics under it would be hidden, and one over it would darken
          // the ground ring too. The pool is reused every frame, so the tint
          // is set on every path, not only the watered one.
          ns.setTint(isWatered && !selected ? WATERED_TINT : 0xffffff);
          scene.terrainCache?.offer(ns);
          if (terrainLayers) for (const frame of terrainLayers) {
            const overlay = Render.terrainSpriteAt(scene, noiseIdx++);
            if (setTextureIfDifferent(overlay, texKey, frame)) overlay.setDisplaySize(CELL_PX, CELL_PX);
            overlay.setPosition(groundX, groundY).setTint(0xffffff).setVisible(true);
            scene.terrainCache?.offer(overlay);
          }

          if (rockOverlay) {
            const overlay = Render.terrainSpriteAt(scene, noiseIdx++);
            if (setTextureIfDifferent(overlay, rockOverlay.key, rockOverlay.frame)) overlay.setDisplaySize(CELL_PX, CELL_PX);
            overlay.setPosition(Math.round(sx), Math.round(sy)).setTint(0xffffff).setVisible(true);
            scene.terrainCache?.offer(overlay);
          }
          // A bed overlays its logical cell, but cannot remove the dual tile
          // beneath it: that tile also supplies neighbouring half-cells.
          if (selected && isTilled) {
            const bed = Render.terrainSpriteAt(scene, noiseIdx++);
            const key = `tilled_${Math.abs(h) % TILLED_VARIANTS}`;
            if (setTextureIfDifferent(bed, key)) bed.setDisplaySize(CELL_PX, CELL_PX);
            bed.setPosition(Math.round(sx), Math.round(sy)).setTint(isWatered ? WATERED_TINT : 0xffffff).setVisible(true);
            scene.terrainCache?.offer(bed);
          }
        } else {
          ns.setVisible(false);
        }
      }

      // Road-name label — one compact whole-word text per anchor cell (worldgen
      // drops an anchor every ~12 road cells), laid along the road direction.
      {
        const lt = scene.letterPool[letterIdx++];
        // Anchors exist only on road and path tiers, so this gate also keeps
        // lookups cheap.
        if (!isTilled && (isRoadType(type) || type === T_PATH)) {
          // Look up this cell's label anchor from its owning tile.
          const ix2 = _ringIX[_si], iy2 = _ringIY[_si];
          const entry = WorldGen.tileCache.get(WorldGen.tileKey(_ringTX[_si], _ringTY[_si]));
          const info = entry && entry.roadLabels && entry.roadLabels[`${ix2}_${iy2}`];
          if (info) {
            // Anchored at the cell centre; the word overhangs neighbouring
            // cells along its rotation, which is fine — map labels do too.
            // worldgen pre-normalizes angle into (-90°, 90°] so the text is
            // never upside down.
            // Text and ink: Render.roadLabelView. A pooled Text re-bakes its
            // texture on every style call, so restyle only on a change.
            const view = Render.roadLabelView(entry, ix2, iy2, type, info);
            if (lt._inkKey !== view.ink) {
              const ink = RoadOverlay.labelInk(view.ink);
              lt.setColor(ink.fill).setStroke(ink.halo, 3).setShadow(0, 1, ink.lip, 0, false, true);
              lt._inkKey = view.ink;
            }
            lt.setText(view.text).setPosition(sx + CELL_PX / 2, sy + CELL_PX / 2)
              .setRotation(info.angle).setVisible(true);
            // Rotated bounds include the text's halo. Leave a small gap at
            // junctions; the next anchor along a crowded road can still label it.
            const bounds = lt.getBounds();
            const gap = 4;
            const overlaps = roadLabelBounds.some(b =>
              bounds.left < b.right + gap && bounds.right + gap > b.left &&
              bounds.top < b.bottom + gap && bounds.bottom + gap > b.top);
            if (overlaps) lt.setVisible(false);
            else roadLabelBounds.push(bounds);
          } else {
            lt.setVisible(false);
          }
        } else {
          lt.setVisible(false);
        }
      }

      // The PIER plank — the only sprite left on the cobblePool (a street's paving
      // is the road band's own texture, road_overlay.js).
      {
        const cs = scene.cobblePool[cobbleIdx++];
        // Cell size, no resize: the plank art tiles edge-to-edge across
        // adjacent pier cells (vertical OR horizontal runs) and any resize
        // opens a seam. Fully opaque — it's a solid walkway.
        if (type === PIER && !isTilled) {
          // Swapped only when it differs, like the ground sprite above.
          if (cs.texture.key !== 'selected_pier_deck') {
            cs.setTexture('selected_pier_deck');
            cs.setDisplaySize(CELL_PX, CELL_PX);
          }
          cs.setPosition(Math.round(sx + CELL_PX / 2), Math.round(sy + CELL_PX / 2))
            .setTint(0xffffff)
            .setAlpha(1)
            .setVisible(true);
        } else {
          cs.setVisible(false);
        }
      }

    }
  }
  for (let i = noiseIdx; i < scene.noisePool.length; i++) scene.noisePool[i].setVisible(false);
  scene.terrainCache?.flush();
  // Mining and arriving tiles change the exposed-face mask, including seams.
  // Geometry stays retained while the compass or fractional camera position moves.
  const caveCells = [];
  if (scene.depth > 0 && typeof FloorWallMaterials !== 'undefined') {
    const open = (c, r) => T(c, r) !== WorldGen.T.CAVE_WALL && T(c, r) !== UNMAPPED_T;
    for (let row = -1; row <= VIEW_CELLS; row++) for (let col = -1; col <= VIEW_CELLS; col++) {
      if (T(col, row) !== WorldGen.T.CAVE_WALL) continue;
      const mask = (open(col, row - 1) ? 1 : 0) | (open(col + 1, row) ? 2 : 0)
        | (open(col, row + 1) ? 4 : 0) | (open(col - 1, row) ? 8 : 0);
      const at = cellScreenXY(scene, col - half, row - half, 0, 0, PHASE(row));
      const diagonalMask = (!open(col - 1, row - 1) ? 1 : 0) | (!open(col + 1, row - 1) ? 2 : 0)
        | (!open(col + 1, row + 1) ? 4 : 0) | (!open(col - 1, row + 1) ? 8 : 0);
      caveCells.push({ x: at.x, y: at.y, ax: AX(col, row), ay: AY(col, row), mask, diagonalMask });
    }
  }
  Render.drawCaveWalls(scene, caveCells, -fracX * CELL_PX, -fracY * CELL_PX);
  // Hide sprites retained by a scene that previously used the flat wall atlas.
  for (const sprite of scene._caveEdgePool || []) sprite.setVisible(false);

  // Short broken columns are floor decoration: no object, collision or tap target.
  // Polygon mode draws these same source-ring sites into its floor canvas.
  const columnPool = scene._castleColumnPool || (scene._castleColumnPool = []);
  let columnUsed = 0;
  if (!POLY && (scene.depth ?? 0) === 0 && scene.noiseContainer) {
    const { tiles } = overlayFrame(scene, entry => !!entry.buildingShapes);
    for (const { tx, ty, entry } of tiles) for (const shape of entry.buildingShapes) {
      if (shape.tier !== 12) continue;
      const sites = CastleStyles.columnSites(shape.key, shape.ring,
        entry.tileEdgeM / (entry.cellsPerEdge || scene.cellsPerTile));
      if (!sites.length) continue;
      const claimed = !scene.isClaimedKey || scene.isClaimedKey(shape.key);
      const texture = CastleStyles.columnTexture(scene, claimed);
      if (!texture) continue;
      for (const site of sites) {
        const at = worldMetersToScreen(scene, tx * entry.tileEdgeM + site.x, ty * entry.tileEdgeM + site.y);
        if (at.x < scene.viewLeft - 16 || at.x > scene.viewLeft + scene.viewSize + 16
          || at.y < scene.viewTop - 20 || at.y > scene.viewTop + scene.viewSize + 20) continue;
        let sprite = columnPool[columnUsed++];
        if (!sprite) {
          sprite = scene.add.image(0, 0, texture, site.height).setOrigin(0.5, 1);
          scene.noiseContainer.add(sprite); columnPool.push(sprite);
        }
        sprite.setTexture(texture, site.height).setPosition(Math.round(at.x), Math.round(at.y)).setVisible(true);
      }
    }
  }
  for (let i = columnUsed; i < columnPool.length; i++) columnPool[i].setVisible(false);
  // Building outline pass — runs AFTER all cells are filled so a neighbour
  // cell's fillRect can't overpaint the shared boundary. For each building cell,
  // stroke each side whose 4-neighbour isn't itself a building.
  const isB = isBuildingType;
  // Two building cells belong to DIFFERENT buildings when both are owned, sit in
  // the same tile (matching salt in the high bits), and carry different local
  // ids. Across a tile seam we can't compare local ids reliably, so we treat the
  // edge as merged (no seam) — avoids slicing a single building that was clipped
  // across two tiles.
  const seamBetween = (a, b) =>
    a !== 0 && b !== 0 && (a >>> 16) === (b >>> 16) && a !== b;
  // A building cell's edge is a "wall" — gets the tier's outline / extrusion —
  // when the 4-neighbour isn't a building at all, OR is a different building.
  // This makes abutting footprints that merged into one block each draw their
  // own silhouette, so they read as separate structures.
  //
  // ONE WALL PER SHARED EDGE. Where two DIFFERENT buildings of the SAME tier abut,
  // both cells would draw the boundary and the drawings do not coincide (a castle's
  // south wall hangs 6px below the gridline, its neighbour's north wall rises 6px
  // above it: a double rampart). So only the NORTH cell of a horizontal pair and
  // the WEST cell of a vertical pair draws it.
  //
  // Only same-tier neighbours dedupe: different materials keep their own wall.
  const wallEdge = (col, row, dc, dr) => {
    const nb = T(col + dc, row + dr);
    if (!isB(nb)) return true;                                          // open ground → outer wall
    if (!seamBetween(OWN(col, row), OWN(col + dc, row + dr))) return false;   // same building → no wall
    if (nb === T(col, row) && (dc === -1 || dr === -1)) return false;   // partner already drew it
    return true;
  };
  // drawCells also paints animated ground each frame. Walls only rebuild on
  // exact terrain/ownership/grid changes, then scroll as one retained batch.
  let tiledWallsDirty = false;
  if (perspectiveWalls) {
    const key = `${baseCellIX}|${baseCellIY}|${_bandKey}|${POLY}|${scene.viewCenterX}|${scene.viewCenterY}`
      + `|${scene.viewLeft}|${scene.viewTop}|${scene.viewSize}`;
    tiledWallsDirty = Render.tiledWallsDirty(scene, key, types, owners, unclaimed,
      _ringSyntheticBuilding, _ringPhase) || !scene._wallPerspective?.tiled;
    if (tiledWallsDirty) WallPerspective.begin(scene, 'tiled');
    WallPerspective.offset(scene, 'tiled', -fracX * CELL_PX, -fracY * CELL_PX);
  }
  // Pseudo-3D extrusion: see BUILDING_FACE_COLOR / BUILDING_FACE_PX at module
  // scope — the same wall the polygonal overlay extrudes its rings with.
  const SOUTH_FACE_COLOR = BUILDING_FACE_COLOR;
  const SOUTH_FACE_PX = BUILDING_FACE_PX;
  _washCells.length = 0;
  for (let row = -1; row <= VIEW_CELLS; row++) {
    for (let col = -1; col <= VIEW_CELLS; col++) {
      const type = T(col, row);
      if (!isB(type)) continue;
      // POLYGONAL mode: the floor, the wash, the pickets, the extrusion, the
      // outline and the ramparts are all drawn from the source ring by
      // building_overlay.js. Synthetic civic blocks have no polygon and keep
      // this complete tiled floor/wall path; mapped buildings skip it.
      if (polygonBuilding(col, row)) continue;
      if (perspectiveWalls && !tiledWallsDirty) continue;
      const ox = col - half, oy = row - half;
      const { x: sx, y: sy } = cellScreenXY(scene, ox, oy,
        perspectiveWalls ? 0 : fracX, perspectiveWalls ? 0 : fracY, PHASE(row));
      if (perspectiveWalls) {
        // Architectural walls stay attached to their ground edges. The shared
        // renderer extrudes each prism toward screen up, with its cap extending
        // into the footprint; individual wall sprites must not billboard.
        const edges = [
          [0, -1, sx, sy, sx + CELL_PX, sy, 0, 1],
          [1, 0, sx + CELL_PX, sy, sx + CELL_PX, sy + CELL_PX, -1, 0],
          [0, 1, sx + CELL_PX, sy + CELL_PX, sx, sy + CELL_PX, 0, -1],
          [-1, 0, sx, sy + CELL_PX, sx, sy, 1, 0],
        ];
        let style;
        if (type === 12) {
          const owner = castleOwner(col, row);
          const material = buildingBackgroundMaterial(CastleStyles.get(owner, !UNCLAIMED(col, row)));
          const crest = material.rampart.woodTop ? material.wood : material.stone;
          const si = (row + 2) * RING + (col + 2);
          const damage = CastleStyles.damageCell(owner, _ringIX[si], _ringIY[si]);
          const missing = [];
          if (material.rampart.broken) missing.push(2);
          if (damage && !missing.includes(damage.missing)) missing.push(damage.missing);
          style = { height: material.rampart.wallHeight, thickness: material.rampart.topDepth,
            face: material.stone.FACE, top: crest.BODY, crownTop: crest.LITE, dark: material.stone.SHADOW,
            merlons: material.rampart.merlons, toothWidth: material.rampart.toothWidth,
            toothHeight: material.rampart.toothHeight, missing };
        } else if (type === 11) {
          const wood = n => buildingBackgroundColor(UNCLAIMED(col, row)
            && typeof unclaimedMaterialColor === 'function'
            ? unclaimedMaterialColor(unclaimedShade(n)) : n);
          style = { height: WallMaterials.WOOD.height, thickness: WallMaterials.WOOD.thickness, tint: wood(0xffffff),
            face: wood(0xa67434), top: wood(0xa67434), dark: wood(0x6b4520) };
        } else {
          const face = buildingBackgroundColor(UNCLAIMED(col, row)
            && typeof UNCLAIMED_BUILDING_BASE !== 'undefined'
            ? unclaimedMaterialColor(unclaimedShade(UNCLAIMED_BUILDING_BASE.faces[type]))
            : SOUTH_FACE_COLOR[type] || 0x444444);
          style = { height: SOUTH_FACE_PX[type] || 7, thickness: 1,
            face, top: BiomeProfiles.mixHex(face, 0xffffff, 0.16),
            dark: BiomeProfiles.mixHex(0x000000, face, 0.65) };
        }
        for (const [dc, dr, ax, ay, bx, by, nx, ny] of edges) {
          if (!wallEdge(col, row, dc, dr)) continue;
          if (type === 11) {
            // Separate pickets retain the palisade gaps on every compass axis.
            const count = Math.max(1, Math.round(CELL_PX / WallMaterials.WOOD.pitch));
            for (let i = 0; i < count; i++) {
              const t = i / count, end = Math.min(1, t + WallMaterials.WOOD.width / CELL_PX);
              WallPerspective.palisade(scene, 'tiled', { ...style, nx, ny,
                ax: ax + (bx - ax) * t, ay: ay + (by - ay) * t,
                bx: ax + (bx - ax) * end, by: ay + (by - ay) * end });
            }
          } else {
            WallPerspective.addSegment(scene, 'tiled', { ...style, ax, ay, bx, by, nx, ny });
          }
        }
        continue;
      }
      // Note it for the unclaimed wash below, with the depth its south wall
      // extrudes into the row underneath so the wash covers the wall face too
      // (tier 11 pickets stand 5 px proud; 9 and 12 use their own face depth).
      // A castle takes no wash — it is DRAWN unclaimed (the palette pick in the
      // tier-12 branch below, the second turret texture, and the court floor's
      // own base colour above). Everything else gets the overlay.
      if (type !== 12 && UNCLAIMED(col, row) && typeof UNCLAIMED_BUILDING_BASE === 'undefined') {
        // How far this cell's art spills out of it — only where the south edge
        // actually carries a wall. Extending every cell upward banded the whole
        // footprint: an interior cell's rect overlapped its neighbour's, so the
        // shared pixels got washed twice and read as stripes.
        const face = wallEdge(col, row, 0, 1)
          ? (type === 11 ? 5 : (SOUTH_FACE_PX[type] || 4)) : 0;
        _washCells.push(sx, sy, face);
      }
      // Tier 11 (mid-rise) — palisade-fenced wood floor: pointed pickets along every
      // perimeter edge, no silhouette/extrusion. Drawn instead of tier 9/12 styling.
      if (type === 11) {
        const wood = n => buildingBackgroundColor(UNCLAIMED(col, row) && typeof unclaimedMaterialColor === 'function'
          ? unclaimedMaterialColor(unclaimedShade(n)) : n);
        const WOOD_BODY = wood(0xa67434), WOOD_SHADOW = wood(0x6b4520), WOOD_TIP = wood(0x3a240e);
        const PICKETS = 8, PW = 4;   // 8 pickets × 4px = 32px = CELL_PX
        // South: pickets stand below the cell, tips touching the cell edge.
        if (wallEdge(col, row, 0, 1)) {
          for (let i = 0; i < PICKETS; i++) {
            const px = sx + i * PW;
            g.fillStyle(WOOD_BODY, 1);   g.fillRect(px, sy + CELL_PX, 3, 5);
            g.fillStyle(WOOD_SHADOW, 1); g.fillRect(px + 2, sy + CELL_PX, 1, 5);
            g.fillStyle(WOOD_TIP, 1);    g.fillRect(px + 1, sy + CELL_PX - 1, 1, 1);
          }
        }
        // North/East/West: 3px palisade-top strip with dark stripes between pickets.
        const stripeH = (x, y) => {
          g.fillStyle(WOOD_BODY, 1);   g.fillRect(x, y, CELL_PX, 3);
          g.fillStyle(WOOD_SHADOW, 1); g.fillRect(x, y + 2, CELL_PX, 1);
          g.fillStyle(WOOD_TIP, 1);
          for (let i = 1; i < PICKETS; i++) g.fillRect(x + i * PW - 1, y, 1, 3);
        };
        const stripeV = (x, y) => {
          g.fillStyle(WOOD_BODY, 1);   g.fillRect(x, y, 3, CELL_PX);
          g.fillStyle(WOOD_SHADOW, 1); g.fillRect(x + 2, y, 1, CELL_PX);
          g.fillStyle(WOOD_TIP, 1);
          for (let i = 1; i < PICKETS; i++) g.fillRect(x, y + i * PW - 1, 3, 1);
        };
        if (wallEdge(col, row, 0, -1)) stripeH(sx, sy);
        if (wallEdge(col, row, -1, 0)) stripeV(sx, sy);
        if (wallEdge(col, row, 1, 0)) stripeV(sx + CELL_PX - 3, sy);
        continue;
      }
      // Tier 12 (castle) — STONE RAMPART. The front (south) and back (north)
      // walls carry bold merlons that rise UP from the wall line with clear
      // crenel gaps, aligned across cells. Broad side-wall caps join the
      // horizontal walks; merlon roofs share their grid.
      // Drawn INSTEAD of the tier-9/12 extrusion + outline below.
      if (type === 12) {
        // Resolve the same owner identity and condition as the tower and
        // polygon overlay. Returned colours already include weathering.
        const material = buildingBackgroundMaterial(CastleStyles.get(castleOwner(col, row), !UNCLAIMED(col, row)));
        const crest = material.rampart.woodTop ? material.wood : material.stone;
        const _DBG = (typeof window !== 'undefined') && window.__RAMPART_DEBUG;
        const STONE_LITE = crest.LITE, STONE_BODY = crest.BODY;
        const STONE_SHADOW = crest.SHADOW, STONE_DARK = material.stone.DARK;
        const STONE_FACE = material.stone.FACE, STONE_SIDE = material.stone.SIDE;
        const MERLONS = material.rampart.merlons, SPAN = CELL_PX / MERLONS;
        const MW = material.rampart.toothWidth, MOFF = (SPAN - MW) >> 1;
        const TOOTH_H = material.rampart.toothHeight;
        const CAP = material.rampart.topDepth;
        const WALL = material.rampart.wallHeight;
        // Each section sorts at its lowest masonry base in world metres.
        // Towers and actors use the same ordinary ground-depth pass.
        const si = (row + 2) * RING + (col + 2);
        const ty = _ringTY[si], cm = rowCellM(scene, ty);
        const northY = ty * scene.tileEdgeM + _ringIY[si] * cm;
        const damage = CastleStyles.damageCell(castleOwner(col, row), _ringIX[si], _ringIY[si]);
        const wallChip = (gx, x, y) => {
          if (!damage) return;
          gx.fillStyle(STONE_SHADOW, 0.9); gx.fillRect(x + damage.chip, y + 1, 2, 3);
          gx.fillStyle(STONE_LITE, 0.7); gx.fillRect(x + damage.chip + 2, y + 3, 2, 1);
        };
        // Horizontal battlement crest: a low parapet at `baseY` with merlons
        // rising UP from it, drawn into the supplied graphics layer `gx`. Teeth
        // share the SPAN grid on every wall so front/back crenellations line up.
        const crestH = (gx, x, baseY, dbgTint) => {
          const body = dbgTint ?? STONE_BODY;
          gx.fillStyle(body, 1);   gx.fillRect(x, baseY - CAP, CELL_PX, CAP);
          gx.fillStyle(STONE_LITE, 1); gx.fillRect(x, baseY - CAP, CELL_PX, 1);
          for (let i = 0; i < MERLONS; i++) {
            if ((material.rampart.broken && i === 2) || (damage && i === damage.missing)) continue;
            const mx = x + i * SPAN + MOFF;
            Render.paintRampartTooth(gx, mx, baseY - CAP, MW, CAP, TOOTH_H,
              STONE_FACE, STONE_LITE, STONE_SHADOW);
          }
        };
        // South boundary projects its stone face beyond the floor.
        if (wallEdge(col, row, 0, 1)) {
          const gw = Render.rampartPiece(scene, northY + cm + WALL * cm / CELL_PX);
          Render.paintMasonryFace(gw, sx, sy + CELL_PX, CELL_PX, WALL,
            _DBG ? 0x30a030 : STONE_FACE, STONE_LITE, STONE_DARK, false);
          crestH(gw, sx, sy + CELL_PX, _DBG ? 0x50c050 : undefined);
          wallChip(gw, sx, sy + CELL_PX);
        }
        // North boundary rises into the cell above from its own ground line.
        const SIDE_W = CAP;
        if (wallEdge(col, row, 0, -1)) {
          // The lower ground anchor paints in front. This band belongs to THIS
          // cell and rises into the cell above — so it must also cover the FOOT
          // of any side band descending to the step from a diagonal-above
          // castle cell. Without the widening, that band's last 12px stuck out
          // beside the crest at every stepped top edge / notch: the top wall
          // did not paint over the side wall in the cell above.
          const gb = Render.rampartPiece(scene, northY);
          const extL = (T(col - 1, row - 1) === 12 && wallEdge(col - 1, row - 1, 1, 0)) ? SIDE_W : 0;
          const extR = (T(col + 1, row - 1) === 12 && wallEdge(col + 1, row - 1, -1, 0)) ? SIDE_W : 0;
          Render.paintMasonryFace(gb, sx - extL, sy - WALL, CELL_PX + extL + extR, WALL,
            _DBG ? 0x3060c0 : STONE_FACE, STONE_LITE, STONE_DARK, false);
          crestH(gb, sx, sy - WALL, _DBG ? 0x5080e0 : undefined);
          wallChip(gb, sx, sy - WALL);
          // SOLID crest-height shoulders over the widened columns — the crest
          // rows there must be full stone, not tooth-and-gap, or the covered
          // side band's last pixels still show through beside the teeth. This
          // is what makes the descending band end flush at the band's TOP.
          const shoulder = (x, w) => {
            gb.fillStyle(_DBG ? 0x5080e0 : STONE_BODY, 1);
            const lift = Math.ceil(TOOTH_H);
            gb.fillRect(x, sy - WALL - CAP - lift, w, CAP + lift);
            gb.fillStyle(STONE_LITE, 1);
            gb.fillRect(x, sy - WALL - CAP - lift, w, 1);
          };
          if (extL) shoulder(sx - extL, extL);
          if (extR) shoulder(sx + CELL_PX, extR);
        }
        // Side bands end at the south ground edge. At corners their tie
        // rank leaves horizontal walls in front of the band.
        const bandY = sy - (wallEdge(col, row, 0, -1) ? WALL + CAP : 0);
        const bandBot = sy + (wallEdge(col, row, 0, 1) ? CELL_PX - CAP : CELL_PX);
        const sideShade = (x, innerX) => {
          const gb = Render.rampartPiece(scene, northY + (bandBot - sy) * cm / CELL_PX, 0);
          gb.fillStyle(_DBG ? 0xc03030 : STONE_BODY, 1);   gb.fillRect(x, bandY, SIDE_W, bandBot - bandY);
          gb.fillStyle(STONE_LITE, 1); gb.fillRect(x, bandY, 1, bandBot - bandY);
          gb.fillStyle(_DBG ? 0xe06060 : STONE_LITE, 1);
          // Crenel-grid dashes stay on the cell's own span; skip any dash the
          // shortened bottom would clip so a half-dash can't fray the band end.
          for (let i = 0; i < MERLONS; i++) {
            const dy = sy + i * SPAN + MOFF;
            if (dy + MW <= bandBot && !(material.rampart.broken && i === 2)
              && (!damage || i !== damage.missing)) {
              Render.paintRampartTooth(gb, x, dy, CAP, MW, TOOTH_H,
                STONE_FACE, _DBG ? 0xe06060 : STONE_LITE, STONE_SHADOW);
            }
          }
          // 1px darker line on the wall's INTERIOR edge so the side wall reads as
          // a distinct band instead of blurring into the adjacent floor / wall.
          gb.fillStyle(STONE_SHADOW, 1); gb.fillRect(innerX, bandY, 1, bandBot - bandY);
          if (damage) {
            gb.fillStyle(STONE_SHADOW, 0.9); gb.fillRect(x + 1, sy + damage.chip, 3, 2);
          }
        };
        if (wallEdge(col, row, -1, 0)) sideShade(sx, sx + SIDE_W - 1);
        if (wallEdge(col, row, 1, 0)) sideShade(sx + CELL_PX - SIDE_W, sx + CELL_PX - SIDE_W);
        continue;
      }
      // South wall: tier-specific extrusion, a darker shade of the building
      // tier colour projected one cell downward.
      if (wallEdge(col, row, 0, 1)) {
        const hex = buildingBackgroundColor(UNCLAIMED(col, row) && typeof UNCLAIMED_BUILDING_BASE !== 'undefined'
          ? unclaimedMaterialColor(unclaimedShade(UNCLAIMED_BUILDING_BASE.faces[type]))
          : SOUTH_FACE_COLOR[type] || 0x444444);
        Render.paintMasonryFace(g, sx, sy + CELL_PX, CELL_PX, SOUTH_FACE_PX[type] || 7,
          hex, BiomeProfiles.mixHex(hex, 0xffffff, 0.16), BiomeProfiles.mixHex(0x000000, hex, 0.65));
      }
      // Outer border — fillRect for independent H (4 px) / V (2 px) thickness.
      // Vertical bars start below the top bar so corners are never double-painted
      // (double 50% alpha at the same pixel makes corners darker / look rounded).
      const B = 1;               // left / right border: 1 px
      const BT = type === 12 ? 2 : 1;  // top border: 2 px for LARGE (castle), 1 px otherwise
      g.fillStyle(0x000000, 0.5);
      if (wallEdge(col, row, 0, -1)) g.fillRect(sx,               sy, CELL_PX, BT);
      if (wallEdge(col, row, -1, 0)) g.fillRect(sx,               sy, B, CELL_PX);
      if (wallEdge(col, row, 1, 0)) g.fillRect(sx + CELL_PX - B, sy, B, CELL_PX);
    }
  }
  // ── Somebody else's ────────────────────────────────────────────────────
  // A building the player hasn't taken back is washed toward dark green, so
  // the map answers "what is mine" at a glance.
  //
  // ONE PASS OVER THE FINISHED CELLS, not a tint threaded through the fills above:
  // a 35% wash composites the same as mixing every colour 35% toward it, and this
  // way it cannot miss a part. It runs after the whole building loop because the
  // tier 11 and 12 branches `continue`, so a per-cell wash would land UNDER the
  // palisade and ramparts it must cover.
  if (_washCells.length) {
    // Paint into `gb`, which sits above the terrain graphics, so one pass covers
    // the floor, extrusion/outline and pickets.
    //
    // Castle stones already use their claimed/unclaimed material palette;
    // only the flat trim of other building tiers needs this wash.
    const paint = (gx, colour, alpha) => {
      gx.fillStyle(colour, alpha);
      for (let i = 0; i < _washCells.length; i += 3) {
        gx.fillRect(_washCells[i], _washCells[i + 1], CELL_PX, CELL_PX + _washCells[i + 2]);
      }
    };
    const gbW = scene.rampartBackGfx || g;
    paint(gbW, UNCLAIMED_WASH, UNCLAIMED_WASH_A);
    paint(gbW, UNCLAIMED_MURK, UNCLAIMED_MURK_A);
    _washCells.length = 0;
  }
  if (tiledWallsDirty) WallPerspective.finish(scene, 'tiled');
  // Preserve wall-to-wall overlap within the background, independent of actors.
  if (scene._uprightPieces.length) {
    Render.sortWorldDepth(scene._uprightPieces);
    scene.buildingWallContainer.sort('depth');
  }
  // WHAT THIS LAYER STILL DOES: the unmapped-tile reveal, and nothing else.
  // The darkness (out-of-reach dim, underground dim, low-energy pink, falloff
  // rings) is the lightmap in src/lighting.js, derived from reachDimColor /
  // reachDimAlpha (see Lighting.profile). The white reach OUTLINE is gone too:
  // the plateau is painted per reach cell from cellInReach's own expressions, so
  // the light draws the same cell-exact staircase the tap gate accepts.
  // **Do not put a reach outline back on this layer**: if the boundary stops
  // reading, widen the plateau step (lighting.js) instead.
  const gr = scene.reachGfx || g;
  if (gr !== g) gr.clear();
  // Unmapped-tile reveal: fog fading off cells whose tile arrived within the
  // last UNMAPPED_REVEAL_MS (collected in the cell loop above). It paints onto
  // reachGfx (app.js), not the terrain graphics: in cellGfx — the bottom-most
  // layer — the biome seams, planks, road letters and pads drawn above it
  // would cover the reveal. Falling back to `g` keeps a scene without the
  // layer rendering rather than throwing.
  for (let i = 0; i < _fadeRects.length; i += 3) {
    gr.fillStyle(COLORS[UNMAPPED_T], _fadeRects[i + 2]);
    gr.fillRect(_fadeRects[i], _fadeRects[i + 1], CELL_PX, CELL_PX);
  }

  // Atmosphere washes. Both are single, flat draws over the viewport — the cost
  // of the whole depth-layering effect is one fillRect per frame plus a rim
  // rebuild on the rare frame where the eased colour visibly moved.
  //
  // SURFACE ONLY, for the same reason the out-of-reach dim stays black
  // underground: down there the torch bubble's contrast against dead rock is
  // the entire readability budget, and laying more washes over it — however
  // atmospheric — spends what little is left. The caves already carry their own
  // (much heavier) atmosphere from the depth-scaled dim. Both layers are
  // cleared on the way down so a surface wash can't persist into the dark.
  if (atmos && (scene.depth ?? 0) === 0) {
    const ag = scene.atmosGroundGfx;
    if (ag) {
      ag.clear();
      ag.fillStyle(atmos.haze, ATMOS_GROUND_A);
      ag.fillRect(scene.viewLeft, scene.viewTop, scene.viewSize, scene.viewSize);
    }
    drawAtmosRim(scene, atmos.haze);
  } else if (atmos) {
    scene.atmosGroundGfx?.clear();
    scene.atmosRimGfx?.clear();
    scene.atmosRimGfx?.flush?.();
    scene._atmos.rimKey = -1;   // force a rebuild when we surface again
  }

  // Grid lines align with cell edges. Cells are positioned at
  //   sx = viewCenterX + (ox - fracX) * CELL_PX  (cell center)
  //   left edge = sx - CELL_PX/2 = viewLeft + CELL_PX/2 + (j - fracX) * CELL_PX
  // so grid lines need the same +CELL_PX/2 offset.
  // Dashed grid lines — BAKED (gridGfx is a BakedGfx), only rebuilt on cell crossing.
  // 1,300 lineBetween calls/frame at 60fps fills the GC nursery quickly;
  // the container scroll handles sub-cell movement between redraws.
  const gg = scene.gridGfx;
  // Without a row band the dashes are laid from the viewport corner and do
  // not depend on WHICH cell the anchor is in — the container's sub-cell
  // scroll is the only thing a crossing changes — so the baked image is
  // reused across crossings and repainted only when a band moves the column
  // phase or the viewport itself moves (a resize). A band's phase is
  // per-anchor, so with one in view every crossing still repaints.
  const gridScale = Math.max(1, Math.min(BAKED_MAX_SCALE,
    (typeof RENDER_SCALE === 'number') ? RENDER_SCALE : 1));
  const gridViewKey = `${scene.viewLeft},${scene.viewTop},${scene.viewSize},${gridScale}`;
  const gridDirty = _bandKey !== scene._lastGridBands || gridViewKey !== scene._lastGridView
    || (_bandKey && (baseCellIX !== scene._lastGridIX || baseCellIY !== scene._lastGridIY));
  if (gridDirty) {
    gg.clear();
    scene._lastGridIX = baseCellIX;
    scene._lastGridIY = baseCellIY;
    scene._lastGridBands = _bandKey;
    scene._lastGridView = gridViewKey;
    gg.lineStyle(GRID_LINE.width, GRID_LINE.color, GRID_LINE.alpha);
    const DASH = GRID_LINE.dash, GAP = GRID_LINE.gap;
    const vTop = scene.viewTop, vLeft = scene.viewLeft, vSize = scene.viewSize;
    // Draw at integer-snapped positions (no fracX/fracY) — container handles scroll.
    for (let i = -1; i <= VIEW_CELLS + 1; i++) {
      const x = Math.round(vLeft + i * CELL_PX + CELL_PX / 2);
      const y = Math.round(vTop  + i * CELL_PX + CELL_PX / 2);
      if (!_bandKey) {
        for (let d = vTop; d < vTop + vSize; d += DASH + GAP)
          gg.lineBetween(x, d, x, Math.min(d + DASH, vTop + vSize));
      } else {
        // A row band on another grid (coords.js viewBand) has its own column
        // phase: its vertical lines are drawn row by row, shifted with it.
        for (let d = vTop; d < vTop + vSize; d += DASH + GAP) {
          const d1 = Math.min(d + DASH, vTop + vSize);
          const row = Math.floor((d + DASH / 2 - vTop - CELL_PX / 2) / CELL_PX);
          const px = Math.round(PHASE(Math.max(-2, Math.min(VIEW_CELLS + 1, row))));
          gg.lineBetween(x + px, d, x + px, d1);
        }
      }
      for (let d = vLeft; d < vLeft + vSize; d += DASH + GAP)
        gg.lineBetween(d, y, Math.min(d + DASH, vLeft + vSize), y);
    }
    if (gg.flush) gg.flush();
  }
  scene.gridContainer.setPosition(-fracX * CELL_PX, -fracY * CELL_PX);

  Render.drawTreasureMarks(scene);

  // ── Fog of war ────────────────────────────────────────────────────────────
  // Land the player has never been to is washed FOG_ALPHA grey when enabled. Load-bearing:
  //
  // 1. THE LAYER. It paints scene.fogTex, whose image sits at the very top of the
  //    world display list (above sprites, rim haze, falloff and labels): a darkening
  //    pass lower down only reaches part of the picture (objects stay lit and read as
  //    stickers on dark ground). Fog covers everything, including POI name tablets.
  //
  // 2. THE DIRTY GATE. The image is identical frame to frame until the player
  //    crosses a cell (borderDirty) or something is newly revealed (Fog.revision).
  //    Between crossings the container just SCROLLS by the sub-cell fraction, so the
  //    texture is laid out in whole cells; its 1-cell halo (-1..VIEW_CELLS) keeps
  //    the scroll from exposing an unfogged edge.
  //
  // 3. IT IS A TEXTURE, NOT RECTS. The alpha is a continuous field (fogRampAlpha
  //    over a distance field, bent by world-keyed wisps), sampled at FOG_SUB per
  //    cell and smooth-upscaled to CELL_PX, so no 32px step shows. Walked ground
  //    stays clear and the interior lands on FOG_ALPHA exactly: the wisp taper
  //    (see fogAlphaAt) guarantees both.
  if (scene.fogTex && scene.fogImage && scene.fogContainer) {
    scene.fogContainer.setPosition(-fracX * CELL_PX, -fracY * CELL_PX);
    const fogRev = (typeof Fog !== 'undefined') ? Fog.revision : 0;
    // Underground has its own darkness (the torch bubble) and no persistent
    // map to explore, so fog is a surface feature. Hide it on descent rather
    // than leaving the last surface frame frozen over the cave.
    const fogOn = typeof Fog !== 'undefined' && Fog.enabled && (scene.depth ?? 0) === 0;
    // ...and the UNMAPPED VEIL: a cell whose tile hasn't arrived is already drawn as
    // the animated survey-line fog, so a fully veiled cell is left alone and picked
    // up as ordinary fog when its tile lands. That handover happens mid-fade on no
    // cell crossing, so while anything on screen is veiled the pass stays dirty.
    if (borderDirty || fogRev !== scene._fogRev || fogOn !== scene._fogWasOn
        || scene._fogVeiled) {
      scene._fogRev = fogRev;
      scene._fogWasOn = fogOn;
      let stillVeiled = false;
      scene.fogImage.setVisible(fogOn);
      if (fogOn) {
        // Cells whose tile is still fully veiled are left to the survey-line
        // shimmer, but the pass stays dirty while any of them is on screen.
        for (let row = -1; row <= VIEW_CELLS && !stillVeiled; row++) {
          for (let col = -1; col <= VIEW_CELLS; col++) {
            if (VEIL(col, row) > 0) { stillVeiled = true; break; }
          }
        }
        // The image is laid out in whole cells from the top-left of the halo;
        // the container above carries the sub-cell scroll.
        scene.fogImage.setPosition(scene.viewCenterX + (-1 - half) * CELL_PX,
                                   scene.viewCenterY + (-1 - half) * CELL_PX);
        // Only the actual repaint is timed; the dirty gate above skips the rest.
        const _fogB = window.__boot;
        if (_fogB) {
          const _t0 = performance.now();
          paintFogTexture(scene, VEIL, stillVeiled, baseCellIX, baseCellIY, half);
          _fogB.tick('fog paint', performance.now() - _t0);
        } else {
          paintFogTexture(scene, VEIL, stillVeiled, baseCellIX, baseCellIY, half);
        }
      }
      scene._fogVeiled = stillVeiled;
    }
  }
};

// Labels draw ABOVE the player (depth 50/51 against the player's 10), and a POI
// name anchors BELOW its sprite — so a label routinely lands on the cell the
// player is standing in and covers the character. QC_RULES §3 already says
// ground decals mustn't draw over the player; this is the same rule from the
// other side. Rather than reordering the layers (a label still needs to read
// over a building), any label whose box overlaps the player's fades back.
const LABEL_OVER_PLAYER_ALPHA = 0.3;
// POI names sit a step back from the rest of the map text so they label the
// map without shouting over it.
const POI_LABEL_ALPHA = 0.88;
// The player's screen box, inset a little so a label merely touching the
// sprite's transparent margin doesn't trip it. Null when there's no player
// sprite yet (boot, or a stub scene in tests) — then nothing fades.
function playerScreenBox(scene) {
  const p = scene.player;
  if (!p || !p.visible) return null;
  const inset = 3;
  const w = p.displayWidth, h = p.displayHeight;
  return {
    x0: p.x - w * p.originX + inset, x1: p.x + w * (1 - p.originX) - inset,
    y0: p.y - h * p.originY + inset, y1: p.y + h * (1 - p.originY) - inset,
  };
}
// Dim `tx` when it overlaps `box`; restore it to `base` alpha when it doesn't.
function fadeLabelOverPlayer(tx, box, base = 1) {
  if (!box) { tx.setAlpha(base); return; }
  let w = tx.width, h = tx.height;
  let x0 = tx.x - w * tx.originX, y0 = tx.y - h * tx.originY;
  // Quarter-turned labels (the vertical POI names) occupy the transpose of the
  // text's own box: rotating by -90° maps glyph-run width onto screen Y.
  if (Math.abs(Math.abs(tx.rotation || 0) - Math.PI / 2) < 0.01) {
    const up = (tx.rotation || 0) < 0;   // -90° reads bottom-to-top
    x0 = tx.x - h * tx.originY;
    y0 = up ? tx.y - w * (1 - tx.originX) : tx.y - w * tx.originX;
    const t = w; w = h; h = t;
  }
  const hit = x0 < box.x1 && x0 + w > box.x0 && y0 < box.y1 && y0 + h > box.y0;
  tx.setAlpha(hit ? LABEL_OVER_PLAYER_ALPHA * base : base);
}

// Shared building visibility geometry. These tests use retained vertices and
// boot-time sprite bounds; walking never reads texture pixels or rebuilds art.
Render.pointInBuilding = function(point, ring) {
  return PolygonGeometry.pointInRings([ring], point.x, point.y);
};
// Taps arrive in map coordinates: _unzoomPt has already undone camera zoom
// and heading. Use the faces actually drawn, not a roof's bounding rectangle.
Render.buildingHit = function(scene, sx, sy) {
  if ((scene.depth ?? 0) !== 0) return null;
  const angle = scene.mapRot || 0, sin = Math.sin(angle), cos = Math.cos(angle);
  let key = null, depth = -Infinity;
  const contains = (triangles, x, y) => (triangles || []).some(points =>
    Render.buildingTriangleOverlaps(points, { x0: x, x1: x, y0: y, y1: y }));
  const choose = (id, anchor, offset, triangles) => {
    if (!id || !contains(triangles, sx - offset.x, sy - offset.y)) return;
    const z = sin * (anchor.x + offset.x) + cos * (anchor.y + offset.y);
    if (z >= depth) { key = id; depth = z; }
  };
  // Ramparts and the Canvas fallback are painted in the background layer.
  for (const group of Object.values(scene._wallPerspective || {})) {
    if (!group.gfx.visible) continue;
    for (const [building, triangles] of group.buildings || [])
      choose(building.key, building.anchor, { x: group.x, y: group.y }, triangles);
  }
  const backgroundKey = key;
  key = null; depth = -Infinity;
  const state = scene._lowpoly;
  if (state?.enabled) for (const mesh of state.buildings) {
    if (!mesh.obj?.visible || mesh.obj.alpha === 0) continue;
    choose(mesh.key, mesh.support, { x: state.offsetX || 0, y: state.offsetY || 0 }, mesh.visibleTriangles);
  }
  // Legacy sprite buildings retain their trimmed art extent. Their bodies
  // counterrotate around the ground anchor, unlike the architectural meshes.
  for (const sprite of [...(scene.objectPool || []), ...(scene.towerPool || [])]) {
    const object = sprite._staticObject, appearance = sprite._staticAppearance;
    if (!sprite.visible || sprite.alpha === 0 || !object || !isBuilding(object.kind) || !appearance) continue;
    const anchor = sprite._huAnchor || sprite;
    const z = sin * anchor.x + cos * anchor.y;
    if (Render.spriteArtContains(sprite, appearance, sx, sy, sin, cos) && z >= depth) {
      key = object.id; depth = z;
    }
  }
  return key || backgroundKey;
};
// Does a pooled sprite's TRIMMED art (its ART_BOUNDS, else its frame) cover
// the screen point? The body counterrotates around its ground anchor under
// heading-up, so the point is turned back about that anchor first.
Render.spriteArtContains = function spriteArtContains(sprite, appearance, sx, sy, sin, cos) {
  const anchor = sprite._huAnchor || sprite;
  const dx = sx - anchor.x, dy = sy - anchor.y;
  const x = anchor.x + cos * dx - sin * dy, y = anchor.y + sin * dx + cos * dy;
  const frame = appearance.spec.seatFrame ?? appearance.frameVal ?? 0;
  const art = SpriteLayout.ART_BOUNDS[`${appearance.texKey}:${frame}`];
  const fw = art?.fw ?? sprite.frame?.realWidth ?? sprite.width;
  const fh = art?.fh ?? sprite.frame?.realHeight ?? sprite.height;
  const x0 = sprite.x + ((art?.minX ?? 0) - sprite.originX * fw) * sprite.scaleX;
  const x1 = sprite.x + ((art?.maxX ?? fw) - sprite.originX * fw) * sprite.scaleX;
  const y0 = sprite.y + ((art?.minY ?? 0) - sprite.originY * fh) * sprite.scaleY;
  const y1 = sprite.y + ((art?.maxY ?? fh) - sprite.originY * fh) * sprite.scaleY;
  return x >= Math.min(x0, x1) && x <= Math.max(x0, x1)
      && y >= Math.min(y0, y1) && y <= Math.max(y0, y1);
};
// A TAP ON THE TOP OF A TALL PROP. A prop owns the cell its feet stand in
// (interact.js 'object'), but a tree, a fingerpost or a lamp rises a cell or
// more above its feet, so a tap on its crown lands on the ground cell
// screen-north of it. When that cell holds nothing of its own, the tap goes
// to the prop whose DRAWN art it landed on: the frontmost visible pooled
// sprite whose art contains the point and whose owner stands in a
// NEIGHBOURING cell — never its own cell (that is the ordinary cell hit) and
// never further (a wide canopy does not reach across the map). Buildings
// keep their own path (Render.buildingHit); a fingerpost, drawn as retained
// solids rather than a sprite (Render.drawRoadSignMeshes), answers for the
// visible projected triangles of its post and boards. The caller decides
// whether the tapped cell was bare; this only names what was drawn there.
Render.tallPropHit = function tallPropHit(scene, sx, sy, wm) {
  const angle = scene.mapRot || 0, sin = Math.sin(angle), cos = Math.cos(angle);
  // The tap's cell is resolved only once a drawn candidate asks for it.
  let tap = null, owner = null, depth = -Infinity;
  const neighbour = (o) => {
    tap = tap || worldMetersToAbsCell(scene, wm.x, wm.y);
    const foot = worldMetersToAbsCell(scene, o.x, o.y);
    const d = absCellDelta(scene, foot.cellIX, foot.cellIY, tap.cellIX, tap.cellIY);
    return (d.dx || d.dy) && Math.max(Math.abs(d.dx), Math.abs(d.dy)) <= 1;
  };
  for (const sprite of scene.objectPool || []) {
    const o = sprite._staticObject, appearance = sprite._staticAppearance;
    if (!sprite.visible || sprite.alpha === 0 || !o || !appearance || appearance.visible === false) continue;
    if (isBuilding(o.kind) || !neighbour(o)) continue;
    const anchor = sprite._huAnchor || sprite;
    const z = sin * anchor.x + cos * anchor.y;
    if (z >= depth && Render.spriteArtContains(sprite, appearance, sx, sy, sin, cos)) { owner = o; depth = z; }
  }
  // The retained solids are never counter-rotated: their projected triangles,
  // offset by the group's scroll, lie in the same 1x view space as the tap.
  const group = scene._wallPerspective?.roadSigns;
  if (group?.gfx?.visible) for (const { o, blocks } of scene._roadSignMeshes || []) {
    const support = blocks[0]?.support;
    if (!support || !neighbour(o)) continue;
    const z = sin * (support.x + group.x) + cos * (support.y + group.y);
    if (z < depth) continue;
    const lx = sx - group.x, ly = sy - group.y;
    if (blocks.some(b => b.materialFaces.some(f => f.visible && Render.triangleContains(f.projected, lx, ly)))) { owner = o; depth = z; }
  }
  return owner;
};
Render.triangleContains = function triangleContains([a, b, c], x, y) {
  const s1 = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
  const s2 = (c.x - b.x) * (y - b.y) - (c.y - b.y) * (x - b.x);
  const s3 = (a.x - c.x) * (y - c.y) - (a.y - c.y) * (x - c.x);
  return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
};
// Separating-axis test: unlike triangle bounds, this does not fade empty
// corners beside a pitched roof or the empty middle of a concave footprint.
Render.buildingTriangleOverlaps = function(points, box) {
  if (!box || !points.length) return false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  if (!(x1 >= box.x0 && box.x1 >= x0 && y1 >= box.y0 && box.y1 >= y0)) return false;
  // Project the box's extreme corners directly. A fade query can test many
  // roof triangles; none need temporary corner, axis or projection arrays.
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const ax = b.y - a.y, ay = a.x - b.x;
    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
      const d = p.x * ax + p.y * ay;
      lo = Math.min(lo, d); hi = Math.max(hi, d);
    }
    const boxLo = (ax >= 0 ? box.x0 : box.x1) * ax + (ay >= 0 ? box.y0 : box.y1) * ay;
    const boxHi = (ax >= 0 ? box.x1 : box.x0) * ax + (ay >= 0 ? box.y1 : box.y0) * ay;
    if (!(hi >= boxLo && boxHi >= lo)) return false;
  }
  return true;
};
// Subtract the visible triangle union from the body box. Checking only its
// corners misses courtyard holes; summing triangle areas double-counts overlaps.
// This runs only for candidate faces around the player, never reads texture pixels.
Render.buildingTrianglesCover = function(triangles, box) {
  if (!box || box.x1 <= box.x0 || box.y1 <= box.y0) return false;
  let remaining = [[{x:box.x0,y:box.y0},{x:box.x1,y:box.y0},
    {x:box.x1,y:box.y1},{x:box.x0,y:box.y1}]];
  triangles=triangles.filter(triangle=>Render.buildingTriangleOverlaps(triangle,box));
  // Most frames have no fully hidden body. Reject uncovered corners before
  // allocating clipped polygons; only the rare full-cover candidate needs it.
  if (!remaining[0].every(p=>triangles.some(([a,b,c])=>{
    const cross=(u,v)=>(v.x-u.x)*(p.y-u.y)-(v.y-u.y)*(p.x-u.x);
    const ab=cross(a,b),bc=cross(b,c),ca=cross(c,a);
    return (ab>=-1e-8&&bc>=-1e-8&&ca>=-1e-8)||(ab<=1e-8&&bc<=1e-8&&ca<=1e-8);
  }))) return false;
  const area = poly => Math.abs(poly.reduce((sum,p,i) => {
    const q=poly[(i+1)%poly.length]; return sum+p.x*q.y-q.x*p.y;
  },0))/2;
  for (const triangle of triangles) {
    const [a,b,c]=triangle;
    const winding=Math.sign((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x));
    if (!winding) continue;
    const next=[];
    for (const polygon of remaining) {
      let inside=polygon;
      for (let i=0;i<3 && inside.length;i++) {
        const a=triangle[i],b=triangle[(i+1)%3],keep=[],outside=[];
        const side=p=>winding*((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x));
        for (let j=0;j<inside.length;j++) {
          const p=inside[j],q=inside[(j+1)%inside.length],dp=side(p),dq=side(q);
          (dp>=0?keep:outside).push(p);
          if ((dp>=0)!==(dq>=0)) {
            const t=dp/(dp-dq),cross={x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)};
            keep.push(cross);outside.push(cross);
          }
        }
        if (outside.length>=3 && area(outside)>1e-6) next.push(outside);
        inside=keep;
      }
    }
    remaining=next;
    if (!remaining.length) return true;
  }
  return false;
};
// Whether a standing building's visible faces hide the whole player body from
// in front. It never changes the building: Render.syncPlayerGhost answers it.
Render.buildingCoversPlayer = function(scene, key, footprint, triangles, anchor, offset = { x: 0, y: 0 }) {
  if (key && key === scene.save?.starterShopId) return false;
  const feet = scene.playerScreen?.();
  if (!feet || !scene.player?.visible) return false;
  const { box, view } = Render.headingFadeView(scene, playerScreenBox(scene));
  if (!box) return false;
  const front = view ? view.sin * (anchor.x + offset.x) + view.cos * (anchor.y + offset.y) > view.playerKey
    : anchor.y + offset.y > feet.y;
  if (!front) return false;
  const projected = [];
  for (const triangle of triangles) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of triangle) {
      const x = p.x + offset.x, y = p.y + offset.y;
      const px = view ? view.cos * x - view.sin * y : x;
      const py = view ? view.sin * x + view.cos * y : y;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px);
      y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    if (x1 < box.x0 || x0 > box.x1 || y1 < box.y0 || y0 > box.y1) continue;
    projected.push(triangle.map(p => {
      const x = p.x + offset.x, y = p.y + offset.y;
      return view ? { x: view.cos * x - view.sin * y, y: view.sin * x + view.cos * y } : { x, y };
    }));
  }
  return Render.buildingTrianglesCover(projected, box);
};
Render.playerBuildingKey = function(scene) {
  if ((scene.depth || 0) !== 0 || !scene.playerM || !scene.startWorldM) return null;
  const p = playerWorldM(scene), t = worldMetersToTileCell(scene, p.x, p.y);
  const entry = WorldGen.tileCache.get(WorldGen.tileKey(t.tx, t.ty));
  const i = t.iy * (entry?.cellsPerEdge || scene.cellsPerTile) + t.ix;
  return entry?.ownerKeys?.[entry.owners?.[i]] || null;
};

// Buildings and medium-or-larger trees (fadesOverPlayer) hide the player only
// while their visible art covers the player's body and their shared world
// depth places them in front; every other prop never counts. The occluder
// itself keeps its opacity: Render.syncPlayerGhost draws the player over it.
// Read the boot-time art bounds, never texture pixels; untrimmed procedural
// art uses its frame box.
// On a turned heading-up map (`view`, from Render.headingFadeView) each body
// stands upright at its turned feet, and lower turned feet draw in front, so
// both the boxes and the front test follow the turned feet instead.
Render.objectCoversPlayer = function objectCoversPlayer(s, appearance, box, playerDepth, view = null, onFootprint = false) {
  if (!box || s.visible === false || appearance.layer === WorldLayers.GROUND_DECAL) return false;
  const building = !!s._staticObject && isBuilding(s._staticObject.kind);
  // Standing inside a castle's grounds, its other pieces count as occluders too.
  if (!fadesOverPlayer(s._staticObject) && !(onFootprint && !building)) return false;
  const foot = view && (s._huAnchor || s);
  const front = view ? view.sin * foot.x + view.cos * foot.y > view.playerKey : s.depth > playerDepth;
  if (!front) return false;
  const frame = appearance.spec.seatFrame ?? appearance.frameVal ?? 0;
  const art = appearance.spec.artBounds?.(s) ?? SpriteLayout.ART_BOUNDS[`${appearance.texKey}:${frame}`];
  const fw = art?.fw ?? s.frame?.realWidth ?? s.frame?.width ?? s.width;
  const fh = art?.fh ?? s.frame?.realHeight ?? s.frame?.height ?? s.height;
  const x0 = s.x + ((art?.minX ?? 0) - s.originX * fw) * s.scaleX;
  const x1 = s.x + ((art?.maxX ?? fw) - s.originX * fw) * s.scaleX;
  const y0 = s.y + ((art?.minY ?? 0) - s.originY * fh) * s.scaleY;
  const y1 = s.y + ((art?.maxY ?? fh) - s.originY * fh) * s.scaleY;
  // The art keeps its offsets from its feet; only the feet turn.
  const ox = view ? view.cos * foot.x - view.sin * foot.y - foot.x : 0;
  const oy = view ? view.sin * foot.x + view.cos * foot.y - foot.y : 0;
  return building
    ? x0 + ox <= box.x0 && x1 + ox >= box.x1 && y0 + oy <= box.y0 && y1 + oy >= box.y1
    : x0 + ox < box.x1 && x1 + ox > box.x0 && y0 + oy < box.y1 && y1 + oy > box.y0;
};

// Opacity of the player copy drawn over everything while something hides it.
const PLAYER_GHOST_ALPHA = 0.4;
// The ghost mirrors the body sprite once per rendered frame (game prerender,
// ahead of HeadingUp's upright pass, which turns it about the same feet). It
// shows while any occlusion source last reported cover: the object pass
// (objectCoversPlayer), retained wall groups and low-poly buildings
// (buildingCoversPlayer). Each source keeps its flag on its own live state,
// so a torn-down pass cannot leave a stale ghost behind.
Render.playerCovered = function playerCovered(scene) {
  if (scene._objectsCoverPlayer) return true;
  if (scene._lowpoly?.coversPlayer) return true;
  return Object.values(scene._wallPerspective || {}).some(g => g?.coversPlayer);
};
Render.syncPlayerGhost = function syncPlayerGhost(scene) {
  const ghost = scene.playerGhost, p = scene.player;
  if (!ghost) return;
  const show = !!p && p.visible && p.alpha > 0 && scene.playerWorldContainer?.visible !== false
    && Render.playerCovered(scene);
  if (ghost.visible !== show) ghost.setVisible(show);
  if (!show) return;
  if (ghost.texture !== p.texture || ghost.frame.name !== p.frame.name) ghost.setTexture(p.texture.key, p.frame.name);
  ghost.setPosition(p.x, p.y).setOrigin(p.originX, p.originY).setScale(p.scaleX, p.scaleY)
    .setFlip(p.flipX, p.flipY).setRotation(p.rotation).setAlpha(PLAYER_GHOST_ALPHA * p.alpha);
  if (p.isTinted) ghost.setTint(p.tintTopLeft, p.tintTopRight, p.tintBottomLeft, p.tintBottomRight);
  else if (ghost.isTinted) ghost.clearTint();
  if (scene.playerScreen) ghost._huAnchor = scene.playerScreen();
};

// The turned-map inputs for objectCoversPlayer: the rotation, the player's
// turned feet key, and the player's body box moved to its turned feet. Null on
// a north-up map. Rotating about the origin is enough: only differences
// between turned feet matter, and every position turns the same way.
Render.headingFadeView = function headingFadeView(scene, box) {
  const a = typeof HeadingUp !== 'undefined' ? HeadingUp.angle(scene) : 0;
  const feet = a && scene.playerScreen ? scene.playerScreen() : null;
  if (!feet) return { view: null, box };
  const sin = Math.sin(a), cos = Math.cos(a);
  const ox = cos * feet.x - sin * feet.y - feet.x, oy = sin * feet.x + cos * feet.y - feet.y;
  return {
    view: { sin, cos, playerKey: sin * feet.x + cos * feet.y },
    box: box && { x0: box.x0 + ox, x1: box.x1 + ox, y0: box.y0 + oy, y1: box.y1 + oy },
  };
};

// QC labels read the generated selections, never choose another variant.
// Buffered copies share an identity; prefer a zone's owned POI and the
// nearest visible road-piece midpoint so a clipped street gets one label.
Render.variantLabelRecords = function variantLabelRecords(entries, edgeM, ax, ay, halfM, scene) {
  const zones = new Map(), roads = new Map();
  const inHome = (x, y) => scene && typeof HomeVariant !== 'undefined' && HomeVariant.contains(scene, x, y);
  const visible = (x, y) => inViewBox(x - ax, y - ay, halfM);
  for (const e of entries) {
    for (const a of e.zone && e.zone.anchors || []) {
      const row = typeof ZoneVariants !== 'undefined' && ZoneVariants.byId(a.variant);
      if (!row) continue;
      const id = `zone:${a.kind}:${a.gx},${a.gy}`, prior = zones.get(id);
      if (prior && !a.owned) continue;
      const poi = a.owned && (e.objects || []).find(o => o._poiAt === `${a.lx},${a.ly}`);
      const x = poi ? poi.x : a.gx / 4096 * edgeM;
      const y = poi ? poi.y : a.gy / 4096 * edgeM;
      if (inHome(x, y) || (scene && typeof HomeVariant !== 'undefined' && HomeVariant.discardedAt(scene, x, y))) continue;
      zones.set(id, { id, kind: 'zone', text: `Zone: ${row.name}`, x, y });
    }
    const index = e.streetIndex;
    if (!index || typeof StreetVariants === 'undefined') continue;
    for (const rec of StreetVariants.displayLines(index, edgeM / (index.extent || 4096))) {
      const line = rec.line;
      if (!line || line.length < 2) continue;
      // Clip to the camera window first: a long road can cross the entire
      // view while its tile-piece midpoint lies hundreds of metres away.
      const extent = index.extent || 4096, spans = [];
      let length = 0;
      for (let i = 1; i < line.length; i++) {
        const a = { x: (e.tx + line[i - 1].x / extent) * edgeM, y: (e.ty + line[i - 1].y / extent) * edgeM };
        const dx = (line[i].x - line[i - 1].x) / extent * edgeM;
        const dy = (line[i].y - line[i - 1].y) / extent * edgeM;
        let lo = 0, hi = 1;
        for (const [at, delta, center] of [[a.x, dx, ax], [a.y, dy, ay]]) {
          if (!delta) { if (Math.abs(at - center) > halfM) hi = -1; continue; }
          const t0 = (center - halfM - at) / delta, t1 = (center + halfM - at) / delta;
          lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
        }
        if (hi <= lo) continue;
        const d = Math.hypot(dx, dy) * (hi - lo);
        spans.push({ x: a.x + dx * lo, y: a.y + dy * lo, dx: dx * (hi - lo), dy: dy * (hi - lo), d });
        length += d;
      }
      if (!length) continue;
      let left = length / 2, x, y;
      for (const span of spans) {
        if (left <= span.d) { x = span.x + span.dx * left / span.d; y = span.y + span.dy * left / span.d; break; }
        left -= span.d;
      }
      if (inHome(x, y)) continue;
      const id = `road:${rec.key || rec.lineKey}:${rec.variant || 'plain'}`, distance = (x - ax) ** 2 + (y - ay) ** 2;
      const prior = roads.get(id);
      if (prior && prior.distance <= distance) continue;
      const row = StreetVariants.VARIANT_BY_ID[rec.variant];
      const title = row ? row.title : rec.variant || StreetVariants.roadStoryFor(rec)?.title || 'Plain street';
      roads.set(id, { id, kind: 'road', text: `Road: ${title}${rec.rocks ? ' · rocks' : ''}`, x, y, distance });
    }
  }
  const home = scene && typeof HomeVariant !== 'undefined' && HomeVariant.anchor(scene);
  const records = [...zones.values(), ...roads.values()];
  if (home) records.push({ id: 'home', kind: 'zone', text: 'Zone: Home', x: home.x, y: home.y });
  return records.filter(o => visible(o.x, o.y));
};

Render.drawVariantLabels = function drawVariantLabels(scene, ax, ay, halfM) {
  const pool = scene.variantLabelPool || (scene.variantLabelPool = []);
  if (!scene.debugVariantLabels || scene.depth !== 0) { hidePoolFrom(pool, 0); return; }
  const edge = scene.tileEdgeM, entries = [];
  for (const [key, e] of WorldGen.tileCache) {
    // Shipping entries store coordinates in the cache key, not on the entry.
    const [, tx, ty] = key.split('/').map(Number);
    if (!tileBoxReach(edge, tx, ty, ax - halfM, ay - halfM, ax + halfM, ay + halfM)) continue;
    entries.push({ tx, ty, zone: e.zone, objects: e.objects, streetIndex: StreetVariants.indexFor(e) });
  }
  const records = Render.variantLabelRecords(entries, edge, ax, ay, halfM, scene);
  Render.renderPool(scene, pool, scene.labelContainer, records, (text, o) => {
    const screen = deltaMToScreen(scene, o.x - ax, o.y - ay);
    text.setText(o.text).setPosition(Math.round(screen.x), Math.round(screen.y - 18));
  }, labelFactory('variant'));
};

// Art is a per-save view of surviving sections, never a mutation of the
// generated tile. Include one cell beyond the viewport so off-screen joins
// stay connected. The existing chunk index keeps this walk local.
// Resolve chasm neighbours in absolute cells, across tile-cache boundaries.
Render.chasmArtForObjects = function chasmArtForObjects(scene, holes) {
  const cells = new Set(), positions = holes.map(o => {
    const c = worldMetersToAbsCell(scene, o.x, o.y);
    cells.add(`${c.cellIX}:${c.cellIY}`); return [o, c];
  });
  const result = new Map();
  for (const [o, c] of positions) {
    let mask = 0;
    for (const [dx, dy, bit] of [[0,-1,1],[1,0,2],[0,1,4],[-1,0,8]]) {
      const n = absCellOffset(scene, c.cellIX, c.cellIY, dx, dy);
      if (!cells.has(`${n.cellIX}:${n.cellIY}`)) mask |= bit;
    }
    result.set(o, { _chasmMask: mask, _cell: c });
  }
  return result;
};

Render.connectedArtForTile = function connectedArtForTile(entry, tx, ty, edge, spent, x, y, halfM) {
  const result = new Map(), N = entry.cellsPerEdge;
  if (!N || !edge) return result;
  const step = edge / N, pad = halfM + step, groups = new Map();
  const collect = (o, group) => {
    if (!inViewBox(o.x - x, o.y - y, pad) || isSpent(o, spent)) return;
    const ix = Math.floor((o.x - tx * edge) / step), iy = Math.floor((o.y - ty * edge) / step);
    if (ix < 0 || iy < 0 || ix >= N || iy >= N) return;
    if (!groups.has(group)) groups.set(group, { cells: new Set(), pieces: [] });
    const g = groups.get(group), i = iy * N + ix;
    g.cells.add(i); g.pieces.push([o, i]);
  };
  WorldGen.forEachItemInBox(entry, 'objects', x-pad, y-pad, x+pad, y+pad, o => {
    if (o.kind === 'stronghold_wall' || (o.kind === 'mineralrock' &&
        o.zoneVariant === 'quarry-stronghold' && o.zoneLayer === 'background')) collect(o, 'wall');
  });
  WorldGen.forEachItemInBox(entry, 'wildplants', x-pad, y-pad, x+pad, y+pad, p => {
    const group = ZoneDressing.hedgeGroup(p);
    if (group) collect(p, group);
  });
  for (const [group, {cells, pieces}] of groups) {
    for (const [o, i] of pieces) {
      const frame = QuarryLayout.wallFrameAt(cells, i, N);
      if (group === 'wall') {
        if (o.kind === 'stronghold_wall') result.set(o, frame == null ? { kind: 'mineralrock' } : { variant: frame });
      } else if (group === 'creeping_vine') {
        const mask = (i >= N && cells.has(i-N) ? 1 : 0) | (i%N < N-1 && cells.has(i+1) ? 2 : 0) | (cells.has(i+N) ? 4 : 0) | (i%N > 0 && cells.has(i-1) ? 8 : 0);
        result.set(o, {_plantArt:'creeping_vine',_vineMask:mask});
      } else result.set(o, { _plantArt: frame == null ? 'zone_hedge_single' : 'zone_hedge', _hedgeFrame: frame ?? undefined });
    }
  }
  return result;
};

// Connected walls are architecture. In heading-up mode a stronghold wall run
// or a clipped hedge wall leaves the billboard sprite pools for the retained
// prism batch (wall_perspective.js, source 'props'), attached to its cells
// like a building wall: a billboarded connected frame opens a gap at every
// join as the map turns. Each piece is a core block plus an arm to every
// connected edge, so neighbours meet exactly at the shared cell edge at any
// heading. Height is the step-over lift (ObstacleStep.PROFILES): the top the
// player stands on is the top the camera sees. Hedges keep their visual height
// while the player walks through their cover. Thickness and colours follow
// the north-up sheets (assets/Objects/Stronghold, assets/Objects/Hedges), which
// north-up mode keeps. An isolated wall cell stays its rubble sprite. A lone
// clipped hedge cell is the bare core block (mask 0): its square sprite would
// stand screen-aligned while the ground turns.
const CONNECTED_WALL_ART = Object.freeze({
  vine: Object.freeze({profile:'vine',thickness:24,face:0x3a6e2e,top:0xb4cb44,dark:0x0a3d31}),
  stronghold_wall: Object.freeze({ profile: 'wall', thickness: 8,
    face: 0x6b645f, top: 0xc4b6a8, dark: 0x3d3c3c }),
  hedge: Object.freeze({ profile: 'hedge', thickness: 16,
    face: 0x3a6e2e, top: 0xb4cb44, dark: 0x0a3d31 }),
});
Render.CONNECTED_WALL_ART = CONNECTED_WALL_ART;
// The connected piece a frame item draws as, or null. `art` is the item's
// connectedArtForTile record (objects); plants carry theirs merged in.
Render.connectedWallPiece = function (o, art) {
  if (o.kind === 'stronghold_wall') {
    if (art?.kind === 'mineralrock') return null;
    const frame = art?.variant ?? o.variant;
    if (frame == null) return null;
    return { art: CONNECTED_WALL_ART.stronghold_wall, mask: QuarryLayout.wallMaskForFrame(frame) };
  }
  const look = art?._plantArt ?? o._plantArt;
  if (look === 'creeping_vine') return {art:CONNECTED_WALL_ART.vine,mask:art?._vineMask ?? o._vineMask ?? 0};
  if (look === 'zone_hedge_single') return { art: CONNECTED_WALL_ART.hedge, mask: 0 };
  if (look !== 'zone_hedge') return null;
  const frame = art?._hedgeFrame ?? o._hedgeFrame;
  if (frame == null) return null;
  return { art: CONNECTED_WALL_ART.hedge, mask: QuarryLayout.wallMaskForFrame(frame) };
};
// Footprint rectangles [x0, y0, x1, y1] in cell pixels (0..CELL_PX) for a
// connection mask (N=1, E=2, S=4, W=8, QuarryLayout's order): the core block,
// then an arm from the core to each connected edge.
Render.connectedWallFootprints = function (mask, thickness) {
  const C = CELL_PX, lo = (C - thickness) / 2, hi = (C + thickness) / 2;
  const rects = [[lo, lo, hi, hi]];
  if (mask & 1) rects.push([lo, 0, hi, lo]);
  if (mask & 2) rects.push([hi, lo, C, hi]);
  if (mask & 4) rects.push([lo, hi, hi, C]);
  if (mask & 8) rects.push([0, lo, lo, hi]);
  return rects;
};
// Trace the union of the core and its connected arms once per cell. Open
// boundary edges join adjacent cells exactly; only exposed sides get a bevel.
Render.connectedWallOutline = function (mask, thickness) {
  const C = CELL_PX, lo = (C - thickness) / 2, hi = (C + thickness) / 2;
  const axis = [0, lo, hi, C], occupied = new Set(['1,1']);
  if (mask & 1) occupied.add('1,0');
  if (mask & 2) occupied.add('2,1');
  if (mask & 4) occupied.add('1,2');
  if (mask & 8) occupied.add('0,1');
  const edges = new Map(), add = (x, y, a, b) => edges.set(`${x},${y}`, [a, b]);
  for (const key of occupied) {
    const [x, y] = key.split(',').map(Number);
    if (!occupied.has(`${x},${y - 1}`)) add(x, y, x + 1, y);
    if (!occupied.has(`${x + 1},${y}`)) add(x + 1, y, x + 1, y + 1);
    if (!occupied.has(`${x},${y + 1}`)) add(x + 1, y + 1, x, y + 1);
    if (!occupied.has(`${x - 1},${y}`)) add(x, y + 1, x, y);
  }
  const start = edges.keys().next().value, ring = [];
  let key = start;
  do {
    const [x, y] = key.split(',').map(Number);
    ring.push({ x: axis[x], y: axis[y] }); key = edges.get(key).join(',');
  } while (key !== start);
  const points = PolygonGeometry.removeCollinear(ring);
  const openEdges = points.map((a, i) => {
    const b = points[(i + 1) % points.length];
    return !!((a.y === 0 && b.y === 0 && (mask & 1)) || (a.x === C && b.x === C && (mask & 2))
      || (a.y === C && b.y === C && (mask & 4)) || (a.x === 0 && b.x === 0 && (mask & 8)));
  });
  return { points, openEdges };
};
// Draw this frame's connected walls and hedges as retained prisms; returns the
// frame items drawn there so the sprite pools skip them. Geometry sits on the
// cells' terrain slots (absCellScreenCentre) in zero-pan space and scrolls
// through the group offset; it rebuilds only when the anchor cell, the row
// bands, the viewport or the set of visible pieces changes.
Render.drawConnectedWallPrisms = function (scene, objectItems, plantItems, connectedArt) {
  const drawn = new Set();
  const perspective = typeof WallPerspective !== 'undefined';
  if (!perspective || !WallPerspective.active(scene)) {
    if (perspective) WallPerspective.clear(scene, 'props');
    scene._connectedWallKey = null;
    return drawn;
  }
  const pc = viewAnchorCell(scene), base = viewAnchorAbsCell(scene, pc);
  const fracX = pc.cx - Math.floor(pc.cx), fracY = pc.cy - Math.floor(pc.cy);
  let key = `${base.cellIX}|${base.cellIY}|${viewBandKey(scene, pc, base.cellIY, (VIEW_CELLS - 1) / 2)}`
    + `|${scene.viewCenterX}|${scene.viewCenterY}|${scene.viewLeft}|${scene.viewTop}|${scene.viewSize}|v${scene._vineRevision || 0}`;
  const pieces = [];
  const collect = (item, o, art) => {
    const piece = Render.connectedWallPiece(o, art);
    if (!piece) return;
    drawn.add(item);
    const cell = worldMetersToAbsCell(scene, o.x, o.y);
    pieces.push({ piece, cell });
    key += `|${cell.cellIX}:${cell.cellIY}:${piece.art.profile}:${piece.mask}`;
  };
  for (const item of objectItems) collect(item, item.o, connectedArt?.get(item.o));
  for (const item of plantItems) collect(item, item.p, null);
  Render.prismGroupPass(scene, 'props', '_connectedWallKey', key,
    -fracX * CELL_PX, -fracY * CELL_PX, (group) => {
      // Walls and hedges keep one part per cell in the shared world sort. A
      // pass made only of low vines stays in the raised-prop layer and bakes
      // its retained Canvas triangles into one image until the key changes.
      const onlyVines = pieces.length > 0 && pieces.every(({ piece }) => piece.art.profile === 'vine');
      const cacheVines = onlyVines && typeof Phaser !== 'undefined'
        && scene.sys?.game?.renderer?.type === Phaser.CANVAS;
      group.perWall = !cacheVines;
      group.gfx._wallCanvasCache = cacheVines;
      if (!cacheVines) group.gfx._wallCanvasLayer = null;
      for (const { piece, cell } of pieces) {
        const centre = absCellScreenCentre(scene, pc, cell.cellIX, cell.cellIY);
        const x0 = centre.x + fracX * CELL_PX - CELL_PX / 2, y0 = centre.y + fracY * CELL_PX - CELL_PX / 2;
        const profile = ObstacleStep.PROFILES[piece.art.profile];
        const height = profile.heightPx ?? profile.liftPx;
        const outline = Render.connectedWallOutline(piece.mask, piece.art.thickness);
        WallPerspective.material(scene, 'props', piece.art.profile === 'vine' ? 'vine' : piece.art.profile === 'hedge' ? 'hedge' : 'stone',
          outline.points.map(p => ({ x: x0 + p.x, y: y0 + p.y })), height,
          { openEdges: outline.openEdges,
            capRegions: Render.connectedWallFootprints(piece.mask, piece.art.thickness).map(([ax, ay, bx, by], i) =>
              ({ x0: x0 + ax, y0: y0 + ay, x1: x0 + bx, y1: y0 + by, horizontal: bx - ax > by - ay, joints: i !== 0 })),
            canvasCache: piece.art.profile === 'vine',
            textureOriginX: cell.cellIX * CELL_PX - x0, textureOriginY: cell.cellIY * CELL_PX - y0 });
      }
    });
  return drawn;
};

// Retained textured blades sort by their grounded roots among actors and props.
Render.drawGrassPrisms = function (scene, plantItems) {
  const drawn = new Set();
  if (typeof WallPerspective === 'undefined' || !WallMaterials.prepareGrass(scene)) return drawn;
  const pc = viewAnchorCell(scene), base = viewAnchorAbsCell(scene, pc);
  const fx = (pc.cx - Math.floor(pc.cx)) * CELL_PX, fy = (pc.cy - Math.floor(pc.cy)) * CELL_PX;
  const pieces = [];
  let key = `${scene.depth}|${base.cellIX}|${base.cellIY}|${viewBandKey(scene, pc, base.cellIY, (VIEW_CELLS - 1) / 2)}|${scene.viewCenterX}|${scene.viewCenterY}|${scene.viewSize}`;
  for (const item of plantItems) {
    if (!WorldGen.isGrassCover({ ...item.p, kind: 'wildplant' }) || !item.p.wildId || item.p._pickedRemnant) continue;
    const cell = worldMetersToAbsCell(scene, item.p.x, item.p.y);
    const sparseClump = item.p._streetArt === 'grass_clump';
    pieces.push({...cell, sparseClump}); drawn.add(item); key += `|${cell.cellIX}:${cell.cellIY}:${sparseClump}`;
  }
  if (!pieces.length) { WallPerspective.clear(scene, 'grass'); scene._grassPrismKey = null; return drawn; }
  Render.prismGroupPass(scene, 'grass', '_grassPrismKey', key, -fx, -fy, (group) => {
    group.renderDepth = scene.depth ?? 0; group.perWall = true;
    group.atlas = scene.textures.get(WallMaterials.GRASS.texture);
    for (const cell of pieces) {
      const at = absCellScreenCentre(scene, pc, cell.cellIX, cell.cellIY);
      const x = at.x + fx - CELL_PX / 2, y = at.y + fy - CELL_PX / 2;
      const points = [{ x, y }, { x: x + CELL_PX, y }, { x: x + CELL_PX, y: y + CELL_PX }, { x, y: y + CELL_PX }];
      const faces = WallMaterials.geometry('grass', points, WallMaterials.GRASS.height,
        { ...cell, cellSize: CELL_PX, underdark: WorldGen.floorProfile(scene.depth || 0)?.biome === 'underdark' });
      // Keep each blade at its own root in the shared actor sort. Caching a
      // whole cell at its centre put every blade behind an actor standing in
      // the front half, including the blades that should cover their feet.
      for (let blade = 0; blade < faces.length; blade += 2) {
        const { x: cx, y: cy } = faces[blade].billboard;
        const bladeScale = cell.sparseClump ? WallMaterials.GRASS.sparseScale : 1;
        const half = WallMaterials.GRASS.width * bladeScale / 2;
        WallPerspective.prism(scene, 'grass', [{ x: cx - half, y: cy - half }, { x: cx + half, y: cy - half },
          { x: cx + half, y: cy + half }, { x: cx - half, y: cy + half }], 0, WallMaterials.GRASS.height * bladeScale,
          { face: 0x7f7f46, top: 0x7f7f46, dark: 0x7f7f46 }, null, false,
          { materialFaces: faces.slice(blade, blade + 2) });
      }
    }
  });
  return drawn;
};

// Loose props share the wall mesh projection and actor depth sorting. Keep
// vertices in cell space; sub-cell movement only offsets the retained group.
Render.drawLowPolyProps = function (scene, items) {
  const drawn = new Set();
  if (typeof PropLowPoly === 'undefined' || typeof WallPerspective === 'undefined'
      || !scene.textures?.exists(PropLowPoly.ATLAS.key)) return drawn;
  const pc = viewAnchorCell(scene), base = viewAnchorAbsCell(scene, pc);
  const fx = (pc.cx - Math.floor(pc.cx)) * CELL_PX, fy = (pc.cy - Math.floor(pc.cy)) * CELL_PX;
  const pieces = [];
  let key = `${scene.depth}|${base.cellIX}|${base.cellIY}|${viewBandKey(scene, pc, base.cellIY, (VIEW_CELLS - 1) / 2)}|${scene.viewCenterX}|${scene.viewCenterY}|${scene.viewSize}`;
  for (const item of items) {
    const o = item.o;
    const kind = o.kind === 'chest' && chestLook(o).texKey === 'box' ? 'crate' : null;
    if (!kind) continue;
    if (typeof WorldArtProfile !== 'undefined' && WorldArtProfile.enabled
        && WorldArtProfile.spec(o, scene, {}).key) continue;
    const cell = worldMetersToAbsCell(scene, o.x, o.y);
    const frame = chestLook(o).frame;
    drawn.add(item); pieces.push({ o, kind, cell, frame });
    key += `|${o.id}:${cell.cellIX}:${cell.cellIY}:${kind}:${frame}`;
  }
  if (!pieces.length) {
    WallPerspective.clear(scene, 'looseProps'); scene._loosePropKey = null; return drawn;
  }
  Render.prismGroupPass(scene, 'looseProps', '_loosePropKey', key, -fx, -fy, (group) => {
    group.perWall = true; group.renderDepth = scene.depth ?? 0;
    group.atlas = scene.textures.get(PropLowPoly.ATLAS.key);
    for (const { o, kind, cell, frame } of pieces) {
      const at = absCellScreenCentre(scene, pc, cell.cellIX, cell.cellIY);
      const mesh = PropLowPoly.geometry(kind, { x: at.x + fx, y: at.y + fy, id: o.id, frame });
      WallPerspective.prism(scene, 'looseProps', mesh.points, 0, mesh.top, mesh.colors, null, true, mesh);
    }
  });
  return drawn;
};

// Fingerposts are small closed solids (StreetSigns.mesh) on the same retained
// mesh path, in a group of their own on the cel wall sheet, whose wood slots
// they sample (roadSignTexel) under their cel tints. One part per solid: a board pointing at the camera
// draws over the post and one pointing away draws behind it, while every part
// shares the post's foot as its support, so the sign sorts against the player
// as one. The foot keeps its sub-cell seat beside the road edge
// (StreetSigns.cornerSeats); only the anchor cell's scroll offsets the group.
// The retained pieces stay on the scene for the tap (Render.tallPropHit).
const roadSignTexel = (material, s, t) => WallMaterials.texel(material === 'top' ? 'woodTop' : 'woodSide', s, t);
Render.drawRoadSignMeshes = function (scene, items) {
  const drawn = new Set();
  if (typeof StreetSigns === 'undefined' || typeof WallPerspective === 'undefined'
      || typeof WallMaterials === 'undefined' || typeof PropLowPoly === 'undefined') return drawn;
  const pc = viewAnchorCell(scene), base = viewAnchorAbsCell(scene, pc);
  const fx = (pc.cx - Math.floor(pc.cx)) * CELL_PX, fy = (pc.cy - Math.floor(pc.cy)) * CELL_PX;
  const pieces = [];
  let key = `${scene.depth}|${base.cellIX}|${base.cellIY}|${viewBandKey(scene, pc, base.cellIY, (VIEW_CELLS - 1) / 2)}|${scene.viewCenterX}|${scene.viewCenterY}|${scene.viewSize}`;
  for (const item of items) {
    const o = item.o;
    if (o.kind !== 'roadsign') continue;
    const cell = worldMetersToAbsCell(scene, o.x, o.y);
    drawn.add(item); pieces.push({ o, cell });
    key += `|${o.id}:${cell.cellIX}:${cell.cellIY}`;
  }
  if (!pieces.length) {
    WallPerspective.clear(scene, 'roadSigns'); scene._roadSignKey = null; scene._roadSignMeshes = null; return drawn;
  }
  const pxPerM = CELL_PX / scene.cellM;
  Render.prismGroupPass(scene, 'roadSigns', '_roadSignKey', key, -fx, -fy, (group) => {
    group.perWall = true; group.renderDepth = scene.depth ?? 0;
    const meshes = scene._roadSignMeshes = [];
    for (const { o, cell } of pieces) {
      const at = absCellScreenCentre(scene, pc, cell.cellIX, cell.cellIY);
      const centre = absCellCenterMeters(scene, cell.cellIX, cell.cellIY);
      const x = at.x + fx + (o.x - centre.x) * pxPerM, y = at.y + fy + (o.y - centre.y) * pxPerM;
      const support = { x, y, order: group.blocks.length }, first = group.blocks.length;
      for (const part of StreetSigns.mesh(o, { x, y, texel: roadSignTexel })) {
        WallPerspective.prism(scene, 'roadSigns', part.points, 0, StreetSigns.ART.post.height, part.colors, support, true,
          { materialFaces: part.faces, topOutline: PropLowPoly.outline(part.faces, StreetSigns.ART.ink) });
      }
      meshes.push({ o, blocks: group.blocks.slice(first) });
    }
  });
  return drawn;
};

// The resident board replaces the delivery bubble. Portraits use the same
// identity as conversation, including Tilly's housed face after moving in.
Render.residentPlaque = function residentPlaque(scene, house) {
  if ((scene.depth || 0) !== 0 || house?.id === scene.save?.starterShopId) return null;
  const resident = NPC.residentOf(scene.save, house);
  return resident ? { id: resident.id, name: resident.name, portrait: NPC.portrait(scene, resident) } : null;
};
Render.RESIDENT_PLAQUE = Object.freeze({ size: 24, fill: '#293c35', rim: '#d8bc83' });

// Can this object throw a light BEFORE drawObjects' sprite cull — one whose
// glow reaches past its art (a restored building or Home, a torch, a grove
// shrine, a viewpoint's scope)? The one predicate the sprite walk offers by
// and the per-tile list below is derived by.
function offersPreCullLight(o) {
  const k = o.kind;
  return isBuilding(k) || k === 'furniture' || k === 'temple' || k === 'torch' || k === 'waystone' || k === 'grove_shrine' || k === 'vista_scope'
    || !!(typeof Macros !== 'undefined' && Macros.visitKindForObject(o));
}
// A tile's pre-cull lights (util.js derivedObjects — re-derived only when the
// objects array moves), at entry[PRE_CULL_LIGHTS] so the light walk queries
// it through the chunk index like any tile array. Null when there are none.
const PRE_CULL_LIGHTS = '_preCullLights';
function preCullLightList(entry) {
  const list = derivedObjects(entry, PRE_CULL_LIGHTS, offersPreCullLight);
  return list.length ? list : null;
}

// The orb marks only chests captured in its visible-view snapshot. Opening
// a chest cancels its marker immediately, without changing any reward state.
function orbChestRevealPhase(o, reveals, now, spent) {
  if (o.kind !== 'chest' || spent.opened.has(o.id) || isSpent(o, spent)) return -1;
  const started = reveals?.get(o.id);
  if (started == null) return -1;
  const age = now - started;
  return age >= 0 && age < CONSUMABLE_SPEC.orb.chestRevealMs
    ? age / CONSUMABLE_SPEC.orb.chestRevealMs : -1;
}

// Depth band for non-sprite overlays that share the world layer (crop timer
// badges, pet hearts). World sprites take depths 0..n from drawObjects'
// z-order pass, so anything at Z_OVERLAY is guaranteed to sit above all of them.
const Z_OVERLAY = 10000;
// The player's magic traps lie on the ground in the hidden scuff tinted with
// their glow's own row colour (Lighting.KINDS.magic_trap) — one colour, two
// readers. Read at load: lighting.js loads before this file.
const MAGIC_TRAP_TINT = (typeof Lighting !== 'undefined' && Lighting.KINDS.magic_trap)
  ? Lighting.KINDS.magic_trap.colour : 0xff3cdc;
// Sign ink for themed houses → matches the role's primary colour (same
// hue we mix into the brick base under each one), so the label and the
// foundation read as the same "house identity" at a glance. Plain houses /
// forts / castles fall back to neutral inks below.
const _ROLE_INK = {
  trailer:    '#a8b0c0',
  blacksmith: '#c25a3a',
  workshop:   '#e4be82',
  trader:     '#ffae5c',
  shop:     '#5ddcc0',
  wizard:     '#b98cff',   // arcane violet
  turret:     '#9aa49a',   // the fort's mossy stone — it is a piece of castle
};
// Fallback inks for the non-specialty building kinds.
const _CASTLE_INK = '#e0c060';   // gold — fits the "vault" flavor
const _FORT_INK   = '#9aa49a';   // mossy stone — military
const _HOUSE_INK  = '#d6c9a8';   // warm parchment — plain residential
const _houseSignInk = (o, role) => {
  if (role && _ROLE_INK[role]) return _ROLE_INK[role];
  if (o.tier === 12) return _CASTLE_INK;
  if (o.tier === 11) return _FORT_INK;
  if (o.tier === 9)  return _HOUSE_INK;
  return Shops.shopInk(o);
};
// Lighten any #rgb / #rrggbb sign colour 30% toward white. Applied to every
// house label so the whole set of signs reads a shade brighter against the
// building art. Non-hex inputs pass through unchanged.
const _lighten30 = (col) => {
  const n = parseHex(col);
  return n == null ? col : cssOf(mixHex(n, 0xffffff, 0.30));
};
// ── Map text: ONE family ───────────────────────────────────────────────────
// Every label drawn over the map — POI names and crate labels, shop signs
// and their plates, crop timers, pet hearts, the creature status markers
// and the QC variant labels — is a row here, and every row is the POI
// label's style unless it says otherwise: bold 10px mono in a pale cool-blue
// ink (the "this is a place" cue), a 2px near-black outline (pale glyphs on
// their own vanish against pale ground — sand, concrete, the commercial
// zone's tiling) and a soft drop shadow for the lift. Seven pools used to
// carry seven hand-typed styles (8 to 11px, three stroke colours) with no
// stated reason. What a row may still say: a smaller SIZE where the text
// sits inside a cell or under another label (the crop timer, a plate's name),
// a background CHIP where it reads over busy art, `stroke: false` for a chip
// or a bare glyph, its ORIGIN (where it hangs off its point) and its DEPTH
// (the labels layer, or the world overlay band Z_OVERLAY).
const LABEL_INK       = '#d8e6ff';   // white with a subtle cool-blue tint
const CRATE_LABEL_INK = '#ffffff';   // a loose supply crate: a pickup, not a place
const LABEL_STROKE    = '#14110c';
const LABEL_STROKE_W  = 2;
const LABEL_SHADOW    = 'rgba(0,0,0,0.75)';
const LABEL_STYLES = {
  // POI names (vertical, up the chest's right side) and crate labels.
  poi:     { origin: [0.5, 0], depth: 50, padding: { x: 4, y: 3 } },
  // A house's sign, tucked under its doorstep, in the role's own ink.
  sign:    { origin: [0.5, 0], depth: 50 },
  // A symbol-less plate's name (drawShopPlate), in the plate's ink — no
  // outline, the plate is the contrast.
  plate:     { size: 9, stroke: false, align: 'center', origin: [0.5, 0], depth: 50 },
  // A growing crop's timer, in the bottom-right corner of its own cell.
  timer:   { size: 9, color: '#ffffff', background: 'rgba(0,0,0,0.7)', padding: { x: 2, y: 1 }, stroke: false, origin: [1, 1], depth: Z_OVERLAY },
  // The 💗 over a tame creature — a glyph, no outline. 7 px: at the 10 px
  // default the heart was as wide as the pet (owner's call: 30% smaller).
  heart:   { size: 7, weight: '', stroke: false, origin: [0.5, 1], depth: Z_OVERLAY },
  // A creature's status word (Zzz, ♥) over its crown, in the status's ink.
  status:  { origin: [0.5, 1], depth: Z_OVERLAY },
  // The QC zone / road variant labels (?variantlabels), on a dark chip.
  variant: { color: '#fff0c4', background: '#172620', padding: { x: 3, y: 2 }, stroke: false, origin: [0.5, 1], depth: 60 },
};
// A pooled Text slot in one of those styles: the `create` Render.renderPool
// takes for every label pool, so a style is set once at creation and never
// re-applied per frame.
function labelFactory(style) {
  const st = LABEL_STYLES[style];
  return (scene) => {
    const cfg = { ...phaserFontUI(`${st.weight ?? 'bold'} ${st.size || 10}px`.trim()), color: st.color || LABEL_INK };
    if (st.align) cfg.align = st.align;
    if (st.stroke !== false) { cfg.stroke = LABEL_STROKE; cfg.strokeThickness = LABEL_STROKE_W; }
    if (st.background) cfg.backgroundColor = st.background;
    if (st.padding) cfg.padding = st.padding;
    const tx = scene.add.text(0, 0, '', cfg).setOrigin(st.origin[0], st.origin[1]).setDepth(st.depth);
    if (st.stroke !== false) tx.setShadow(1, 1, LABEL_SHADOW, 2, true, true);
    return tx;
  };
}

// ── Contact shadows: one ellipse, a few looks ──────────────────────────────
// Every standing thing casts the same 'bldg_shadow' ellipse (it feathers
// toward its rim, so the numbers are tuned for what SHOWS: the bottom half
// that spills onto the cell). A look is the ellipse's aspect (height over
// width) and alpha. Props and buildings share the ground look; a creature's
// is flatter — it rides the hop, so a squatter ellipse reads as the ground
// under it — and fainter still when airborne, the standard "how high is it"
// cue. A wild plant's ellipse is the prop rule off its seated art at the
// plant alpha (wildplantShadow).
// `dy` lifts the ellipse off the ground point: a creature's feet stand on
// the ellipse's middle rather than its top edge (the elite's rune circle
// shares the creature look's centre).
const SHADOW_LOOK = {
  prop:     { aspect: 0.42, alpha: 0.45 },
  building: { aspect: 0.42, alpha: 0.25 },
  creature: { aspect: 0.34, alpha: 0.32, dy: -3 },
  airborne: { aspect: 0.34, alpha: 0.20, dy: -3 },
  plant:    { alpha: 0.55 },
};
// Seat the pooled shadow sprite `s` as a `look` ellipse `w` px wide, centred
// on (x, y) — the art's ground point, rounded by the caller. `h` only for a
// look without an aspect (the plant's, measured off its art).
function seatShadow(s, look, w, x, y, h = w * SHADOW_LOOK[look].aspect) {
  setTextureIfDifferent(s, 'bldg_shadow');
  s.setOrigin(0.5, 0.5).setDisplaySize(w, h).setPosition(x, y + (SHADOW_LOOK[look].dy || 0)).setAlpha(SHADOW_LOOK[look].alpha);
}

// Size contact shadows from visible art bounds, excluding transparent padding.
// The pivot is shared with the building; the inset remains screen-vertical.
Render.buildingShadow = function (appearance, textures, point) {
  const anchor = Render.objectGroundAnchor(appearance, textures, point);
  const frame = textures?.getFrame?.(appearance.texKey, appearance.frameVal);
  const art = SpriteLayout.ART_BOUNDS[`${appearance.texKey}:${appearance.frameVal ?? 0}`];
  const fw = art?.fw ?? frame?.width ?? CELL_PX;
  const fh = art?.fh ?? frame?.height ?? CELL_PX;
  const scale = appearance.scl, sy = scale * appearance.scaleYMul;
  const width = Math.max(8, ((art?.maxX ?? fw) - (art?.minX ?? 0)) * scale * 1.12);
  const height = width * SHADOW_LOOK.building.aspect;
  return { anchor, width, height,
    x: Math.round(point.x) + appearance.dxPx
      + (((art?.minX ?? 0) + (art?.maxX ?? fw)) / 2 - appearance.origin[0] * fw) * scale,
    y: Math.round(point.y) + appearance.dyPx
      + ((art?.maxY ?? fh) - appearance.origin[1] * fh) * sy - height * 0.35 };
};

// Contact-shadow width under a creature, per kind (px at scale 1). Per-kind
// rather than measured, because creature sheets animate (a measured shadow
// would pulse frame to frame).
// FLAT GROUND MARKS. The elite's rune circle and the player's GPS ring are
// one kind of paint: baked top-down at GROUND_MARK.bakePx (scene_create.js
// bakeGroundMark), every stroke over a dark under-stroke and a soft halo of
// its own ink so it reads on sand and snow as well as grass, then laid flat on
// the ground by drawing it `tilt` as tall as it is wide (the south camera's
// 45° tilt, map-perspective.md). Drawn `px` wide the strokes land at the
// weight they were designed at (a 2px line in the bake is under 1px on
// screen) — the light touch both marks share.
//
// A mark is baked as a ROTATION STRIP, one frame per `stepDeg` of turn over
// the period after which its shape repeats, and never rotated as a sprite: a
// sprite rotated after it is squashed tilts the ellipse onto its end instead
// of turning the circle on the ground. That holds for the compass too — when
// heading-up turns the map, the mark is counter-rotated like a contact
// shadow (heading_up.js) and the map's turn goes into the strip frame
// (Render.groundMarkFrame), so the ellipse stays flat and its runes or
// ticks still turn with the ground.
const GROUND_MARK = {
  bakePx: 96,
  px: 42,
  tilt: 0.5,
  stepDeg: 3,
  // [line width in the bake, colour, alpha]: under-stroke, halo, line.
  strokes: (ink) => [[6, '#000', 0.5], [5, ink, 0.18], [2, ink, 1]],
};
// The GPS ring's geometry in bake px: a ring around the feet with four short
// ticks crossing it (an open ring, never a filled disc — a small gold disc is a
// coin in this game), a strip over the 90° after which the ticks repeat. The
// walk-home lead stops on the ring (app.js). Its own on-screen width and tilt
// rather than GROUND_MARK's (at the shared 0.5 tilt it read squashed), and
// the facing caret's paint rather than the rune circle's halo: a gold line on
// a dark outline, and no drop shadow — the marker is paint on the ground, and
// a soft shadow under it read as a blur. `line` and `outline` are on-screen
// px, as the caret's are (FACING_CHEVRON).
const GPS_RING = { r: 30, tick: 5, periodDeg: 90, px: 34, tilt: 0.6,
  line: 1.2, outline: 2.8, ink: '#ffe066' };
// Physical distance controls appearance independently of map zoom and heading.
// Nearing the body the ring fades out, and at the feet nothing is drawn — no
// disc or second shadow that follows the fix. Fully the gold ring from
// `fade.ringCells` out, gone within `fade.hideCells`.
GPS_RING.fade = { hideCells: 0.25, ringCells: 2.5 };
Render.gpsMarkerStyle = function gpsMarkerStyle(distanceCells) {
  const F = GPS_RING.fade;
  const t = Math.max(0, Math.min(1, (distanceCells - F.hideCells) / (F.ringCells - F.hideCells)));
  const scale = 1 - .5 * Math.max(0, Math.min(1, (distanceCells - 1) / 4));
  return {ringAlpha: t, width: GPS_RING.px * scale, height: GPS_RING.px * GPS_RING.tilt * scale};
};
// The ring's stroke passes in bake px, [width, colour, alpha, dy].
GPS_RING.passes = (() => {
  const k = GROUND_MARK.bakePx / GPS_RING.px;
  return [[GPS_RING.outline * k, '#1a1208', 1, 0],
    [GPS_RING.line * k, GPS_RING.ink, 1, 0]];
})();
// The frame of rotation strip `key` showing the mark turned `turnDeg`
// clockwise on screen, with the map's own turn under heading-up folded in.
Render.groundMarkFrame = function groundMarkFrame(scene, key, turnDeg = 0) {
  const frames = Math.max(1, (scene.textures?.get?.(key)?.frameTotal ?? 2) - 1);
  const mapDeg = typeof HeadingUp !== 'undefined' ? HeadingUp.angle(scene) * 180 / Math.PI : 0;
  const f = Math.round((turnDeg + mapDeg) / GROUND_MARK.stepDeg);   // nearest step
  return ((f % frames) + frames) % frames;
};
// The elite rune circle's width at a kind's ordinary size (px), and how fast
// its two bands turn (degrees per second; the inner one against the outer).
// The bakes (scene_create.js) step ELITE_RING_STEP_DEG per frame.
const ELITE_RING_PX = GROUND_MARK.px;
const ELITE_RING_STEP_DEG = GROUND_MARK.stepDeg;
const ELITE_RING_SPIN = { outer: 360 / 14, inner: -1.6 * 360 / 14 };
const CRITTER_SHADOW_W = {
  cow: 30, horse: 26, deer: 26, dog: 22, boar: 20, cat: 20, crow: 18, gull: 18, raven: 18, rabbit: 14, chicken: 14, crab: 14, sea_turtle: 16,
  butterfly: 9, slime: 22, cave_slime: 22, fire_slime: 22, purple_slime: 22, goblin: 22, goblin_archer: 22, goblin_trapper: 22, ghost: 18, plant: 22,
};

// The abs cells live enemies stand on (scene._foeBodies — the bubble's
// foes), never one burrowed or disguised: a disguised treant IS the bush.
Render.foeCells = function foeCells(scene) {
  const cells = new Set();
  for (const c of scene._foeBodies || []) {
    if (Combat.isConcealed(c) || !Combat.isEnemy(c)) continue;
    const at = worldMetersToAbsCell(scene, c.x, c.y);
    cells.add(at.cellIX + '_' + at.cellIY);
  }
  return cells;
};
// A plant that shivers when a foe stands in it: a bush or a hedge
// (ObstacleStep's bush / hedge profiles — the shrubs and berry bushes), and
// long grass (Visibility.grassHide — the snake's hide, the one tell it has).
Render.lurkBush = function lurkBush(p) {
  const plant = p.kind ? p : { kind: 'wildplant', crop: p.crop, _plantArt: p._plantArt };
  const prof = ObstacleStep.profile(plant);
  return prof === ObstacleStep.PROFILES.bush || !!prof?.cover || Visibility.grassHide(plant);
};
// Cull before building sprite, label, shadow and effect lists. Any cover
// removes an actor behind it; scenery (`scenery` true) goes only behind full
// cover (Visibility.hidden).
Render.coverHidden = function coverHidden(scene, o, scenery = false) {
  return typeof Visibility !== 'undefined' && Visibility.hidden(scene, o.x, o.y, scenery);
};
Render.cullCovered = function cullCovered(scene, list, field, scenery = false) {
  let n = 0;
  for (const item of list) if (!Render.coverHidden(scene, item[field], scenery)) list[n++] = item;
  list.length = n;
};

Render.drawObjects = function drawObjects(scene) {
  if (typeof EnemySpawns !== 'undefined') EnemySpawns.refreshHomeFauna(scene, false);
  // Canvas width, for keeping centred labels on screen (see clampTextX in
  // util.js). Computed HERE, not at script top level: VIEW_CELLS / CELL_PX come
  // from app.js, which loads AFTER render.js.
  const CANVAS_W = VIEW_CELLS * CELL_PX;
  // Re-inject the synthetic starter trailer (if any) into its owning tile —
  // worldgen never emits it, so it must be re-added after reloads / eviction.
  if (scene.ensureStarterTrailerObject) scene.ensureStarterTrailerObject();
  const halfM = (VIEW_CELLS / 2 + 1) * scene.cellM;
  // The arrival fade's inner view (Render.arrivalAlpha): a cell short of the
  // visible rim at the live zoom (VIEW_CELLS / mapZoom cells across; the
  // heading-up circle is inscribed in that square), and this frame's clock.
  const arrivalInnerM = Math.max(scene.cellM, (VIEW_CELLS / (2 * (scene.mapZoom || 1)) - 1) * scene.cellM);
  const nowMs = performance.now();
  Render.mintedArrivalFrame();
  // Extra cull reach for house sprites — the art stands bottom-middle on its
  // footprint's centre of mass, so it reaches half its width sideways and its
  // full height north (BUILDING_ART.fort.max: a fort tops out at 3.48 cells
  // wide, 2.34 tall; 2.2 cells plus halfM's own cell covers both). Pinned by
  // test/node/house_scale.test.js.
  const HOUSE_PAD_M = 2.2 * scene.cellM;
  // Both the cull and the projection measure from the CAMERA ANCHOR (normally
  // the player; offset from them while a peek drag is live), so a sprite that
  // slides into view at the leading edge of a peek is kept and drawn where the
  // ground under it went. The tile-neighbourhood scan below stays on the
  // player's own tile — a peek is a few cells, a tile is hundreds.
  const _anchor = viewAnchorWorldM(scene);
  const pWorldX = _anchor.x;
  const pWorldY = _anchor.y;
  // Per-object screen projection: world-meter delta (dx, dy from the anchor)
  // → screen pixels, coords.js deltaMToScreen — the one projection every
  // sprite, label, footprint and light in this frame shares.
  const project = (dx, dy) => deltaMToScreen(scene, dx, dy);
  const objList = [], creatureList = [], plantedList = [], trapList = [];
  // Each visible house resolves one display role from Houses, then carries it
  // on its frame item. The o-based render-spec helpers read this frame cache so
  // art, shadows, labels and readiness never rebuild a competing verdict.
  const houseRoles = new WeakMap();
  // The frame's light sources (src/lighting.js). Filled by the tile scan
  // below as it passes each restored building, then by the campfire list and
  // the player inside Lighting.draw at the end of this pass. Reset here so a
  // light whose owner left the scan (a house re-wrecked, a tile evicted)
  // can't linger.
  const LIGHTS = (typeof Lighting !== 'undefined') ? Lighting : null;
  if (LIGHTS) LIGHTS.beginFrame(scene);
  const pickedSet = setOf(scene.save.picked);
  // Traps the player has already sprung — the one bit of trap state that is
  // stored at all (see src/traps.js), and all the renderer needs to pick
  // between the two textures.
  const sprungSet = setOf(scene.save.sprungTraps);
  // Traps the player has DISARMED with a Trap Disarm Kit (src/traps.js) —
  // gone for good, so unlike sprungSet this one drops the trap from the list
  // entirely rather than picking a texture.
  const disarmedSet = setOf(scene.save.disarmedTraps);
  // Deterministic chest dedupe by game cell — interactables.js › chestCellDedup,
  // the SAME predicate the tap pass (interact.js) builds, so what is drawn and
  // what is tappable can't disagree. One instance per frame: it is stateful
  // (first-seen-wins in this pass's iteration order).
  const isDupChest = chestCellDedup(scene.cellM);
  // Iterate only the player's 3×3 tile neighbourhood, not every entry in
  // WorldGen.tileCache (it grows unboundedly: 50+ tiles x ~50k objects). 9 tiles
  // strictly cover the 11-cell viewport. Save.caught is rebuilt to a Set once per
  // frame for O(1) lookups.
  const caughtSet = setOf(scene.save.caught);
  // Opened chests: dropped from the sprite list below AND never offered to the
  // lightmap — an emptied POI is no longer a place that glows.
  const openedSet = setOf(scene.save.opened);
  // The day ledger (interactables.js dayLedgerAges — id → days since taken):
  // a courier's post, the chapel's blessing or a grove shrine's gift
  // taken TODAY, or a crate inside its restock days — unlit (and a
  // rack or crate hidden) until it comes back.
  const burstSet = dayLedgerAges(scene.save);
  // The frame's spent sets, built ONCE and handed to isSpent (the sprite cull
  // below) and poiLit (the POI light) alike.
  const spentIds = {
    opened: openedSet,
    burst: burstSet,
    // In-memory o.chopped is set by the chop wheel; save.chopped is the source
    // of truth that survives a tile re-rasterize. isSpent checks both.
    chopped: setOf(scene.save.chopped),
    picked: pickedSet,
    burned: setOf(scene.save.burnedObjects),
    burnedGround: burnedGroundLookup(scene, scene.save),
    broken: scene.brokenRockSet || new Set(),
    // The UTC day the tide line is laid for (Scenic.tideLive) — once a frame.
    day: utcDayKey(),
  };
  const pc = scene.playerToWorldCell();
  // Counted inline rather than derived after the loop (one increment per item).
  // _boot_scanned is every object/wildplant/trap the walk touches across the
  // 3×3 tiles plus every creature the pass considers — in the live game the
  // sim bubble's few dozen seats, the whole ring only for standalone callers;
  // _boot_kept is how many survived culling. Objects and wildplants
  // come off WorldGen.forEachItemInBox (the per-tile chunk index).
  // THREE BOXES, one per kind of reach, so no walk opens chunks for a reason
  // it does not have:
  //   · the SPRITE box (sM) — the cull plus a house's art pad (the widest
  //     art); every object's sprite, label and chest light is decided in it;
  //   · the object LIGHT box (lM) — the cull plus the widest light a scanned
  //     object throws (Lighting.objectLightPadCells: Home's ring, a grove
  //     shrine), since a light is offered BEFORE the cull, at halfM + its own
  //     radius. Only the few objects that can light that way are walked in
  //     it: the tile's pre-cull light list (_preCullLights), and only past
  //     the sprite box, which the sprite walk has already offered;
  //   · the WILDPLANT box (wM) — the cull plus the widest light a wild plant
  //     throws (a mushroom's, a cell and a bit).
  const sM = halfM + HOUSE_PAD_M;
  const sx0 = pWorldX - sM, sx1 = pWorldX + sM, sy0 = pWorldY - sM, sy1 = pWorldY + sM;
  const lM = halfM + (LIGHTS ? LIGHTS.objectLightPadCells() * scene.cellM : 0);
  const wM = halfM + (LIGHTS ? LIGHTS.wildplantLightPadCells() * scene.cellM : 0);
  // The lights an object offers before the sprite cull — ONE closure for the
  // sprite walk and the light walk, so the two can never disagree on what
  // an object past the viewport throws. Which objects can offer is
  // offersPreCullLight (module level), the same predicate the per-tile list
  // is derived by.
  const offerPreCullLights = (o, dx, dy) => {
    if (Render.coverHidden(scene, o, true)) return;
    // A restored building (or Home) is a LIGHT as well as a sprite, and
    // its light reaches further than its art: offered to the lightmap
    // before the sprite cull, with its own radius as the margin, so a
    // lantern a cell off-screen still lights the edge it stands past.
    const visit = typeof Macros !== 'undefined' && Macros.visitKindForObject(o);
    if (isBuilding(o.kind) || o.kind === 'furniture' || o.kind === 'temple' || o.kind === 'torch' || o.kind === 'waystone' || o.kind === 'grove_shrine' || visit) LIGHTS.consider(scene, o, dx, dy, halfM);
    // A grove shrine whose gift is still there today ALSO wears the POI
    // light — the one "something to take here" mark (poiLit).
    if ((o.kind === 'grove_shrine' || visit) && poiLit(o, spentIds)) LIGHTS.offerPoi(scene, o.id, dx, dy, halfM);
    // A VIEWPOINT's scope (src/scenic.js): its rest ring's own light
    // (Lighting.KINDS.vista, out to FIRE_REST_R) always, and the POI
    // light on top while today's gift is there — the shrine's rule.
    if (o.kind === 'vista_scope') {
      LIGHTS.consider(scene, o, dx, dy, halfM);
      if (poiLit(o, spentIds)) LIGHTS.offerPoi(scene, o.id, dx, dy, halfM);
    }
  };
  const connectedArt = new Map(), chasmObjects = [];
  // Appearance resolution includes texture lookup and ART_BOUNDS seating. Most
  // generated props never change those inputs, so Render.resolveObjectAppearance
  // below stamps their resolved look on the record itself (_renderAppearance,
  // non-enumerable and scene-owned) and counts only misses. Any in-place
  // mutation of a stamped record must evict the stamp (see Home.makeStarterUsable).
  // Animated/stateful kinds bypass the stamp entirely.
  scene._appearanceResolveCount = 0;
  // wanderCreatures publishes the live 12-cell sim bubble before this pass.
  // The viewport corner is about 7.8 cells away and the widest peek adds 3,
  // still inside the bubble. Direct render tests can skip the sim, so only
  // those callers collect the old ring-order fallback.
  const frameCreatures = Array.isArray(scene._activeCreatures) ? scene._activeCreatures : null;
  const fallbackCreatures = frameCreatures ? null : [];
  let _boot_scanned = 0, _boot_kept = 0, _boot_creatures = 0;
  forEachLoadedTile(pc.tx, pc.ty, (entry, etx, ety) => {
    for (const [o, art] of Render.connectedArtForTile(entry, etx, ety,
        scene.tileEdgeM, spentIds, pWorldX, pWorldY, halfM)) connectedArt.set(o, art);
    {
      const pad = halfM + scene.cellM;
      WorldGen.forEachItemInBox(entry, 'objects', pWorldX-pad, pWorldY-pad, pWorldX+pad, pWorldY+pad, o => {
        if (o.kind === 'ground_hole' && (o.depth || 0) === (scene.depth || 0) && !isSpent(o, spentIds)) chasmObjects.push(o);
      });
    }
    if (entry.reefCorals) WorldGen.forEachItemInBox(entry, 'reefCorals',
      pWorldX - halfM, pWorldY - halfM, pWorldX + halfM, pWorldY + halfM, o => {
        if (typeof HomeVariant !== 'undefined' && !HomeVariant.allows(scene, o)) return;
        objList.push({ o, dx: o.x - pWorldX, dy: o.y - pWorldY });
      }, true);
    if (entry.objects) {
      WorldGen.forEachItemInBox(entry, 'objects', sx0, sy0, sx1, sy1, (o) => {
        _boot_scanned++;
        if (typeof HomeVariant !== 'undefined' && !HomeVariant.allows(scene, o)) return;
        if (o.kind === 'pressure_plate') return; // PressureTraps owns its ground sprite.
        if (Render.coverHidden(scene, o, true)) return;
        if (HiddenObjects.isHidden(scene.save, o)) return;
        const dx = o.x - pWorldX, dy = o.y - pWorldY;
        // Past the sprite box the only thing an object could still do is
        // throw a pre-cull light, and the light walk below offers exactly
        // those — so it is left to that walk, never offered twice.
        if (!inViewBox(dx, dy, sM)) return;
        // Houses are culled with extra margin. Every other object's art is
        // about a cell wide, so its anchor leaving the viewport means its
        // art has left too — but a house stands on its footprint's centre of
        // mass and rises north of it, and a grown fort's roof spans several
        // cells (see _houseScale), so an anchor a little past the rim can
        // still have much of its building on screen. Without the pad, walking onto a big
        // fort's footprint made the whole building vanish and left bare
        // brick. HOUSE_PAD_M is half the widest art the fort cap allows.
        const lim = o.kind === 'house' ? halfM + HOUSE_PAD_M : halfM;
        if (LIGHTS && offersPreCullLight(o)) offerPreCullLights(o, dx, dy);
        if (!inViewBox(dx, dy, lim)) return;
        if (o.kind === 'chest' && isDupChest(o)) return;
        // A live POI is a light too — offered AFTER the dedup (a per-frame
        // first-seen-wins on the cell, so it must see the copies in the
        // order the sprite pass does) and inside the sprite cull, which its
        // small radius makes near enough: a cell off-screen it shows a hand's
        // width of glow at most.
        // Lit while there is something to take (interactables.js poiLit): an
        // unopened chest, and a daily crate / chapel only until today's take.
        if (LIGHTS && o.kind === 'chest' && !offersPreCullLight(o) && poiLit(o, spentIds)) LIGHTS.consider(scene, o, dx, dy, halfM);
        // Anchor outside the ordinary viewport: the SPRITE (and its shadow)
        // still draw, but the label passes skip it — a sign or open/busy
        // plaque for an off-screen building would be clamped to the screen
        // edge, pointing at nothing.
        const wide = !inViewBox(dx, dy, halfM);
        const houseRole = o.kind === 'house' ? Houses.displayRole(scene.save, o) : null;
        if (o.kind === 'house') houseRoles.set(o, houseRole);
        objList.push({ o, dx, dy, wide, houseRole });
        _boot_kept++;
      });
      // The LIGHT walk: the tile's pre-cull lights past the sprite box, out
      // to the widest object light. Order within the light list does not
      // matter (the cookies ADD), and frameKey reads it in walk order, which
      // is as stable step to step as the sprite walk's.
      if (LIGHTS && lM > sM && preCullLightList(entry)) {
        WorldGen.forEachItemInBox(entry, PRE_CULL_LIGHTS, pWorldX - lM, pWorldY - lM, pWorldX + lM, pWorldY + lM, (o) => {
          _boot_scanned++;
          if (typeof HomeVariant !== 'undefined' && !HomeVariant.allows(scene, o)) return;
          if (HiddenObjects.isHidden(scene.save, o)) return;
          const dx = o.x - pWorldX, dy = o.y - pWorldY;
          if (inViewBox(dx, dy, sM)) return;   // the sprite walk's
          offerPreCullLights(o, dx, dy);
        });
      }
    }
    if (!frameCreatures && entry.creatures) fallbackCreatures.push(...entry.creatures);
    // Wild plants render as planted crops at the mature stage (col 4).
    if (entry.wildplants) {
      WorldGen.forEachItemInBox(entry, 'wildplants', pWorldX - wM, pWorldY - wM, pWorldX + wM, pWorldY + wM, (wp) => {
        _boot_scanned++;
        if (typeof HomeVariant !== 'undefined' && !HomeVariant.allows(scene, wp)) return;
        // Most picked plants disappear; fruit bushes leave a plain bush.
        // The source record stays spent for interaction and persistence.
        wp = Render.wildplantView(wp, spentIds);
        if (!wp) return;
        if (Render.coverHidden(scene, wp, true)) return;
        if (HiddenObjects.isHidden(scene.save, wp)) return;
        const dx = wp.x - pWorldX, dy = wp.y - pWorldY;
        // A mushroom is a (faint) light as well as a sprite — offered before
        // the cull like a building, with its own radius as the margin. The
        // wildplant goes as itself, and WHICH plants glow is the one table
        // (items.js WILDPLANT_RULES) Lighting.sourceKind resolves it with.
        if (LIGHTS && wildplantLight(wp.crop)) LIGHTS.consider(scene, wp, dx, dy, halfM);
        if (!inViewBox(dx, dy, halfM)) return;
        // _biome is the terrain the rasterizer stamped on the plant (the flora
        // tint below reads it); _ix/_iy only survive on the wildplants the
        // occupancy pass never saw (cave mushrooms, the sandbox scatter), so
        // the id is what the per-cell variant hash actually keys off.
        plantedList.push({ p: { x: wp.x, y: wp.y, crop: wp.crop, stage: wp.stage ?? MAX_GROWTH_STAGE, wildId: wp.id, _pickedRemnant: wp._pickedRemnant, gasEmitter: wp.gasEmitter,
                                sightBlocking: wp.sightBlocking, zoneVariant: wp.zoneVariant, rockStyle: wp.rockStyle, rockTheme: wp.rockTheme,
                                _cave: wp._cave, _biome: wp._biome, _terrainScale: wp._terrainScale, _plantArt: wp._plantArt, _hedgeFrame: wp._hedgeFrame, _zoneObjectFrame: wp._zoneObjectFrame, _streetArt: wp._streetArt, _ix: wp._ix, _iy: wp._iy, ...connectedArt.get(wp) }, dx, dy });
        _boot_kept++;
      });
    }
    // Traps (src/traps.js) — flat marks on the ground, so they take the same
    // 3×3 scan and the same cull as everything else, and go to their own
    // pool below. An UNDISARMED trap is never dropped from the list on
    // account of its own state: the hidden one is drawn too (that faint
    // scuff is the whole affordance), just in the subtle texture. Which of
    // the two it wears is the ONLY thing sprungSet decides. A DISARMED one
    // is the one case that IS dropped — the kit's whole promise is that the
    // mark is gone, not just retextured.
    if (entry.traps) {
      WorldGen.forEachItemInBox(entry, 'traps',
        pWorldX - halfM, pWorldY - halfM, pWorldX + halfM, pWorldY + halfM, (tr) => {
          _boot_scanned++;
          if (typeof HomeVariant !== 'undefined' && !HomeVariant.allows(scene, tr)) return;
          if (disarmedSet.has(tr.id)) return;
          const dx = tr.x - pWorldX, dy = tr.y - pWorldY;
          if (!inViewBox(dx, dy, halfM)) return;
          trapList.push({ tr, dx, dy, sprung: sprungSet.has(tr.id) });
          _boot_kept++;
        }, true);   // renderPool assigns sprite slots in source-array order
    }
    // A goblin trapper's snares (traps.js LAID traps) — the same mark in the
    // same two textures, on their own session list. Their state is on the
    // record, not the save: gone once expired or disarmed (Traps.isLive),
    // and sprung by `_sprung`.
    if (entry.laidTraps && entry.laidTraps.length && typeof Traps !== 'undefined') {
      const nowMs = Date.now();
      _boot_scanned += entry.laidTraps.length;
      cullToView(entry.laidTraps, pWorldX, pWorldY, halfM, (tr, dx, dy) => {
        if (typeof HomeVariant !== 'undefined' && !HomeVariant.allows(scene, tr)) return;
        if (!Traps.isLive(tr, nowMs)) return;
        trapList.push({ tr, dx, dy, sprung: !!tr._sprung });
        _boot_kept++;
      });
    }
  });
  const consideredCreatures = frameCreatures || fallbackCreatures;
  _boot_scanned += consideredCreatures.length;
  _boot_creatures += consideredCreatures.length;
  // Warm the active creature bubble before viewport culling. Moving or changing
  // depths brings new kinds through this same path without loading the roster.
  if (scene._ensureAsset && typeof SpriteLayout !== 'undefined') {
    for (const c of consideredCreatures) scene._ensureAsset(SpriteLayout.creatureSheet(SpriteLayout.creatureVisualKind(c)));
  }
  // The shared viewport cull runs before caught/surface/visibility checks.
  // In the live game wanderCreatures has already removed the frozen ring
  // seats; the fallback preserves standalone render callers.
  cullToView(consideredCreatures, pWorldX, pWorldY, halfM, (c, dx, dy) => {
    if (typeof HomeVariant !== 'undefined' && !HomeVariant.allows(scene, c)) return;
    if (caughtSet.has(c.id)) return;
    if (Render.coverHidden(scene, c)) return;
    if (typeof EnemySpawns !== 'undefined' && (EnemySpawns.isSurfaceResident(c) || (typeof RareEncounters !== 'undefined' && RareEncounters.isEncounter(c)))) EnemySpawns.surfaceActive(scene, c);
    if (c._surfaceInactive) return;
    if ((c.hidden || c.stealthy) && !c._discovered) return;
    if (!c._burrowed) creatureList.push({ c, dx, dy });
    _boot_kept++;
  });
  // B.count keeps n/sum/worst like B.tick, just printed without 'ms' — the
  // peak answers "how bad does the densest tile get", the average answers
  // "what does a typical frame pay".
  window.__boot?.count?.('drawObjects scanned', _boot_scanned);
  // Creatures come from the small live bubble; standalone render callers fall
  // back to the flat ring because they did not run the simulation first.
  window.__boot?.count?.('drawObjects scanned creatures', _boot_creatures);
  window.__boot?.count?.('drawObjects kept', _boot_kept);
  // Planted crops are tagged with the depth they were sown at (surface = 0 for
  // legacy saves). Only draw the ones that belong to the level you're standing
  // on, so surface farms don't render underground (and future cave crops won't
  // render on the surface).
  const _curDepth = scene.depth ?? 0;
  const cropWork = Crops.forEachInBox(scene.save, _curDepth,
    pWorldX - halfM, pWorldY - halfM, pWorldX + halfM, pWorldY + halfM, p => {
    const dx = p.x - pWorldX, dy = p.y - pWorldY;
    plantedList.push({ p, dx, dy });
  });
  window.__boot?.count?.('crop candidates', cropWork.candidates);
  window.__boot?.count?.('crop index rebuild entries', cropWork.rebuiltEntries);
  // Placed rockfruit stones — overlay the produce icon on each cell in placedRockSet
  // so the player can see what's there. The cell terrain is already rendered as rock
  // (type 10) by drawCells; this adds the visual icon on top.
  if (scene.placedRockSet && PlacedFloor.isSurface(_curDepth)) {
    for (const key of scene.placedRockSet) {
      const [ixStr, iyStr] = key.split('_');
      const absIX = parseInt(ixStr, 10), absIY = parseInt(iyStr, 10);
      const { x, y } = absCellCenterMeters(scene, absIX, absIY);
      const dx = x - pWorldX, dy = y - pWorldY;
      if (!inViewBox(dx, dy, halfM)) continue;
      plantedList.push({ p: { x, y, crop: 'rubble', _placedRock: true }, dx, dy });
    }
  }
  // Placed scarecrows render as world objects — 3-cell-tall single image,
  // anchored at the base so it appears to stand on the cell. Pool reuses
  // objectPool slots so it integrates with depth-sort and viewport clip.
  // The player's MAGIC TRAPS (save.magicTraps) lie on the ground like a
  // snare, so they ride the trap layer: the hidden scuff, tinted MAGIC_TRAP_TINT
  // — the mark that says which cell. The GLOW is the look (Lighting.KINDS
  // .magic_trap, collected by Lighting.collectMagicTraps); this is only what
  // still reads under a noon sun, when a light barely lifts the ground.
  // One colour, two readers: the tint IS the glow's own row colour.
  cullToView(PlacedFloor.forDepth(scene.save.magicTraps, _curDepth), pWorldX, pWorldY, halfM, (mt, dx, dy) => {
    trapList.push({ tr: mt, dx, dy, sprung: false, tint: MAGIC_TRAP_TINT });
  });
  // A placed floor thing drawn as a world object of its own synthetic kind,
  // through the shared object pool so it depth-sorts and clips with
  // everything else: scarecrows, campfires (burned from a coal), lamps. The
  // id is the kind's bare name over the fixed point.
  const placedAs = (list, kind, idWord, extra) => {
    const out = [];
    cullToView(list, pWorldX, pWorldY, halfM, (p, dx, dy) => {
      const o = Render.mintedArrival({ kind, x: p.x, y: p.y, id: `${idWord}_${p.x.toFixed(2)}_${p.y.toFixed(2)}`, ...(extra ? extra(p) : null) });
      out.push({ o, dx, dy });
    });
    return out;
  };
  const scarecrowList = placedAs(PlacedFloor.forDepth(scene.save.scarecrows, _curDepth), '_scarecrow', 'scarecrow');
  const fireNow = Date.now();
  const firesOnDepth = PlacedFloor.forDepth(scene.save.fires, _curDepth);
  const fireList = placedAs(firesOnDepth.filter(f => Campfires.active(f, fireNow)), '_fire', 'fire');
  // Home's empty firepit (save.homeFirepit, seated by _placeHome): a ring of
  // stones on the surface, until a fire is lit in it — then the fire is drawn.
  const pit = scene.save.homeFirepit;
  const firepitList = (pit && _curDepth === 0 && !(scene.save.fires || [])
    .some(f => PlacedFloor.isSurface(f.depth) && sameAbsCell(scene, f.x, f.y, pit.x, pit.y)))
    ? placedAs([pit], '_firepit', 'firepit') : [];
  firepitList.push(...placedAs(firesOnDepth.filter(f => !Campfires.active(f, fireNow)), '_firepit', 'firepit'));
  // STREET LAMPS on a restored street — the same treatment, for the same
  // reason: a lamp STANDS on the ground, so it takes its turn in the screen-row
  // z-order (a lamp behind a house is in front of the house north of it).
  // app.js owns the live list (_updateStreetLamps, refreshed in
  // drawRoadGeometry a moment before this pass) and the same `lit` flag decides
  // the art here and the light in Lighting.collectLamps.
  const lampList = placedAs(scene._streetLamps || [], '_streetlamp', 'lamp',
    (L) => ({ lit: L.lit, tier: L.tier, glow: L.glow, suppressed: L.suppressed, _streetArt: L._streetArt }));

  // Hide objects that are temporarily gone — an opened chest (its pad and label
  // go with it until it refills), a chopped tree, a mined-out mineralrock, a
  // picked-up groundstack. interactables.js › isSpent is the test the tap gate
  // refuses on too, so a thing you cannot see can never be worked. The sets are
  // built ONCE for the frame (`opened` and `picked` come from the POI-light and
  // wildplant passes above) because isSpent runs over every object of the ring.
  // EVERY opened chest vanishes, crates included (an empty-crate sprite read as
  // broken art); the tap target survives (interactables.js flashes "Picked clean
  // already."; the pad + label persist via objList).
  // Only containers with broken art remain after collection (clay pots).
  // Wooden barrels disappear through the ordinary spent-object filter.
  for (const o of HiddenObjects.saved(scene)) {
    if (typeof HomeVariant !== 'undefined' && !HomeVariant.allows(scene, o)) continue;
    const dx = o.x - pWorldX, dy = o.y - pWorldY;
    if (!inViewBox(dx, dy, halfM) || Render.coverHidden(scene, o, true)) continue;
    if (HiddenObjects.isHidden(scene.save, o)) continue;
    objList.push({o, dx, dy});
  }
  Render.cullCovered(scene, objList, 'o', true);
  Render.cullCovered(scene, plantedList, 'p', true);
  Render.cullCovered(scene, trapList, 'tr', true);
  // A stump is visual only: the original tree remains spent for tapping,
  // collision and planting. New crops or furniture hide the old cut base.
  const stumpAt = ({ o, dx, dy }) => {
    if (o.kind !== 'tree' || !(o.chopped || spentIds.chopped.has(o.id))
        || spentIds.burned?.has(o.id) || spentIds.burnedGround?.(o)) return null;
    if (objList.some(it => it.o.id !== o.id && !isSpent(it.o, spentIds) && sameAbsCell(scene, it.o.x, it.o.y, o.x, o.y))
        || plantedList.some(({ p }) => sameAbsCell(scene, p.x, p.y, o.x, o.y))
        || (scene.save.furniture || []).some(p => sameAbsCell(scene, p.x, p.y, o.x, o.y))) return null;
    return { o: Render.mintedArrival({ ...o, kind: 'tree_stump', _stumpOf: treeStumpLook(o) }), dx, dy };
  };
  const stumpSources = [...objList];
  for (const o of scene.save.treeStumps || []) {
    if ((o.depth || 0) !== _curDepth || objList.some(it => it.o.id === o.id)) continue;
    const dx = o.x - pWorldX, dy = o.y - pWorldY;
    if (inViewBox(dx, dy, halfM)) stumpSources.push({ o: { ...o, kind: 'tree', chopped: true }, dx, dy });
  }
  const stumps = stumpSources.map(stumpAt).filter(Boolean);
  const filteredObj = objList.filter(({ o }) => {
    const spent = isSpent(o, spentIds);
    if (o.kind === 'chest' && isBarrel(o) && chestLook(o).smashedKey) { o._smashed = spent; return true; }
    return !spent;
  });
  // Merge in placed scarecrows so they go through the same sprite pool +
  // depth sort as other world objects. Their RENDER_SPEC entry (kind
  // '_scarecrow') anchors the pole base on the placement cell.
  filteredObj.push(...stumps);
  for (const sc of scarecrowList) filteredObj.push(sc);
  for (const fr of fireList) filteredObj.push(fr);
  for (const fp of firepitList) filteredObj.push(fp);
  for (const L of lampList) filteredObj.push(L);
  Render.cullCovered(scene, filteredObj, 'o', true);
  filteredObj.sort((a, b) => a.dy - b.dy);
  const hazardState = EnvironmentHazards.lists(scene);
  const openCaveins = hazardState.caveins.filter(h => h.phase === 'open' && !h.blocked
    && Math.abs(h.x - pWorldX) <= halfM + scene.cellM && Math.abs(h.y - pWorldY) <= halfM + scene.cellM);
  // Chasm sections join edge to edge, so each seats on its terrain slot
  // (coords.js absCellScreenCentre), never on its own rounded projection.
  const chasmPc = viewAnchorCell(scene), chasmAt = new Map();
  for (const [o, art] of Render.chasmArtForObjects(scene, [...chasmObjects, ...openCaveins])) {
    connectedArt.set(o, { _chasmMask: art._chasmMask });
    chasmAt.set(o, absCellScreenCentre(scene, chasmPc, art._cell.cellIX, art._cell.cellIY));
  }
  const appearancePass = Render.objectAppearance(scene, houseRoles);
  const { fruitList, _houseRole, _houseArtH, _houseArtMidPx } = appearancePass;
  for (const item of filteredObj) {
    const art = connectedArt.get(item.o);
    item._appearanceStable = Render.objectAppearanceIsStable(item.o, art);
    item._appearance = Render.resolveObjectAppearance(appearancePass, item.o, art);
  }
  window.__boot?.count?.('object appearances resolved', scene._appearanceResolveCount);
  // Every upright piece shares one continuous ground-Y order. Pixel offsets
  // come from the same seating geometry as the art, converted back to metres.
  const groundY = (it, offsetPx = 0) => pWorldY + it.dy + offsetPx * scene.cellM / CELL_PX;
  // Every support fits within one cell of its anchor, including band ends.
  // Reject distant visible props before copying art records or testing shapes.
  const stepObjects = [];
  const step = playerWorldM(scene);
  // The camera may be peeking elsewhere; support belongs to the body's feet.
  const nearStep = o => inViewBox(o.x - step.x, o.y - step.y, scene.cellM);
  for (const it of filteredObj) {
    if (!nearStep(it.o)) continue;
    const art = connectedArt.get(it.o);
    stepObjects.push(art ? { ...it.o, ...art, _stepSource: it.o } : it.o);
  }
  for (const it of plantedList) {
    if (!it.p.wildId || !nearStep(it.p)) continue;
    stepObjects.push({ ...it.p, kind: 'wildplant', _stepSource: it.p });
  }
  scene._updateObstacleStep?.(stepObjects);
  const supports = new Set((scene._obstacleStep?.supports || []).map(o => o._stepSource || o));
  const whirlwindList = (scene.depth === 0 ? scene._whirlwinds || [] : []).map(h => ({
    h, dx: h.x - pWorldX, dy: h.y - pWorldY,
  })).filter(it => Math.abs(it.dx) <= halfM && Math.abs(it.dy) <= halfM);
  const environmentList = [...hazardState.vents, ...hazardState.sinkholes, ...hazardState.caveins].map(h => ({
    h, dx: h.x - pWorldX, dy: h.y - pWorldY,
  })).filter(it => !it.h.blocked && Math.abs(it.dx) <= halfM + scene.cellM && Math.abs(it.dy) <= halfM + scene.cellM);
  const pressureState = PressureTraps.lists(scene);
  const pressureList = [...pressureState.plates.filter(h => PressureTraps.plateVisible(scene, h)).map(h => ({ h, plate: true })),
    ...pressureState.traps.map(h => ({ h, plate: false }))].map(it => ({
      ...it, dx: it.h.x - pWorldX, dy: it.h.y - pWorldY,
    })).filter(it => Math.abs(it.dx) <= halfM + scene.cellM && Math.abs(it.dy) <= halfM + scene.cellM);
  // The buildings that sort with the world: the low-poly meshes, and the
  // prism path's per-wall parts (Home's interior without low-poly).
  const lowPolyProps = Render.drawLowPolyProps(scene, filteredObj);
  const roadSignMeshes = Render.drawRoadSignMeshes(scene, filteredObj);
  const grassPrisms = Render.drawGrassPrisms(scene, plantedList);
  const zList = typeof BuildingLowPoly !== 'undefined' ? BuildingLowPoly.worldPieces(scene) : [];
  if (typeof WallPerspective !== 'undefined' && WallPerspective.worldPieces) zList.push(...WallPerspective.worldPieces(scene));
  Render.cullCovered(scene, whirlwindList, 'h');
  Render.cullCovered(scene, environmentList, 'h', true);
  Render.cullCovered(scene, pressureList, 'h', true);
  for (const it of pressureList) zList.push({ it, rank: 2, layer: Render.itemLayer(it), groundY: groundY(it) });
  for (const it of environmentList) zList.push({ it, rank: 1,
    layer: Render.itemLayer(it), groundY: groundY(it) });
  for (const it of whirlwindList) zList.push({ it, rank: 3, groundY: groundY(it) });
  const planterGroundY = new Map(filteredObj.filter(it => furnitureSpec(it.o)?.ability === 'plant')
    .map(it => [it.o.id, groundY(it, Render.objectGroundOffsetPx(it._appearance, scene.textures))]));
  for (const it of plantedList) zList.push({ it, rank: it.p.planter ? 2 : 0, layer: Render.itemLayer(it),
    groundY: planterGroundY.get(it.p.planter) ?? groundY(it, Render.wildplantShadow(it.p)?.dyPx || 0) });
  for (const it of filteredObj) zList.push({ it, rank: it.o.kind === 'tower' ? 2 : 1,
    layer: Render.itemLayer(it),
    groundY: groundY(it, Render.objectGroundOffsetPx(it._appearance, scene.textures)) });
  // A segmented boss's piece (the serpent — `boss` is its fight's key,
  // `segIndex` its place behind the head) names its chain so sortWorldDepth
  // can lay the chain head-most on top.
  for (const it of creatureList) zList.push({ it, rank: 3,
    groundY: groundY(it, SpriteLayout.CREATURE_GROUND_DY),
    ...(it.c.boss != null && it.c.segIndex != null ? { chain: it.c.boss, link: it.c.segIndex } : {}) });
  // The ground shadow stays below props. The raised body clears only its
  // supporting step-over props; standing props retain ordinary depth ordering.
  const playerGroundY = scene._wreckRepair?.at?.y ?? Math.max(playerWorldM(scene).y,
    ...zList.filter(row => supports.has(row.it?.o || row.it?.p)).map(row => row.groundY + 0.001));
  if (scene.playerWorldContainer) zList.push({ sprite: scene.playerWorldContainer,
    groundY: playerGroundY, rank: 3 });
  zList.push(...(scene._peerUprightPieces || []));
  const worldList = scene.worldContainer?.list;
  const worldChildCountBefore = worldList?.length ?? 0;
  let worldDepthDirty = Render.sortWorldDepth(zList) || !scene._worldDepthSorted
    || scene._worldDepthChildCount !== worldChildCountBefore;
  scene._worldDepthMembershipDirty = false;
  // Ground decals hold the lowest depths (heading_up.js keeps them first).
  scene._worldDecalCount = zList.filter(row => row.layer === WorldLayers.GROUND_DECAL).length;
  // Phaser's Container.sort walks every pooled child. Mark the order dirty
  // only when a visible sprite's assigned depth actually changes; camera
  // motion changes screen positions but not the world-ground order.
  const setWorldDepth = (sprite, depth) => {
    if (sprite.depth === depth) return;
    sprite.setDepth(depth);
    worldDepthDirty = true;
  };
  // Kinds that stand UP off the ground and therefore cast a contact shadow,
  // DERIVED from the table above (`shadow: true` beside `seat: true`). Buildings
  // (house/tower) get the bespoke footprint math below; every flagged row is a
  // seated sprite, so its shadow derives from the same trimmed art bounds the seat
  // pass uses. Small dropped-item icons omit extra shadows; down-stair decals
  // are holes cut into the ground. Shadow styling does not choose the layer.
  // Soft contact shadows under everything that stands up, rendered into
  // shadowContainer (just below objectsContainer): a feathered dark ellipse at the
  // sprite's ground foot, sized to what actually touches the cell.
  if (scene.shadowPool && scene.shadowContainer) {
    const shadowList = [];
    for (const item of filteredObj) {
      const k = item.o.kind;
      if (k === 'temple' || item._appearance?.groundGeometry) continue;
      // A building drawn from its footprint rather than a sprite (Home,
      // building_overlay.js drawHome) has no art to shadow.
      if (isBuilding(k)) { if (item._appearance?.visible) shadowList.push(item); continue; }
      if (!RENDER_SPEC[k]?.shadow) continue;
      const foot = lowPolyProps.has(item)
        ? { w: item.o.sightBlocking ? 27 : item.o.kind === 'chest' ? 14 : 17, footFromCentre: 0 }
        : roadSignMeshes.has(item) ? { w: StreetSigns.ART.post.side + 4, footFromCentre: 0 }
        : item._appearance?.foot;
      if (foot) shadowList.push({ ...item, _foot: foot });
    }
    for (const item of plantedList) {
      const shadow = Render.wildplantShadow(item.p);
      if (shadow) shadowList.push({ ...item, _plantShadow: shadow });
    }
    Render.renderPool(scene, scene.shadowPool, scene.shadowContainer, shadowList, (s, item) => {
      const { o, dx, dy } = item;
      const { x: sx, y: sy } = project(dx, dy);
      // Heading-up turns a shadow about `_huAnchor`. A pooled slot must not
      // keep the anchor of whatever it shadowed before.
      s._huAnchor = null;
      if (item._plantShadow) {
        const shadow = item._plantShadow;
        seatShadow(s, 'plant', shadow.width, Math.round(sx), Math.round(sy) + shadow.dyPx, shadow.height);
        // Turn with the plant about its cell point (the planted sprite's
        // pool-default anchor), so the ellipse stays under the foot at every
        // heading instead of swinging round the cell with the map.
        s._huAnchor = { x: Math.round(sx), y: Math.round(sy), footDy: shadow.dyPx };
        return;
      }
      // Non-building path: an ellipse centred on the art's base, so its top
      // half tucks behind the sprite and its bottom half spills onto the cell.
      // A shadow narrower than the art (0.9) but dense enough (SHADOW_LOOK
      // .prop) to read against a dark forest floor, without turning a copse
      // into a grid of blobs.
      if (item._foot) {
        const foot = item._foot;
        seatShadow(s, 'prop', Math.max(8, foot.w * 0.9), Math.round(sx),
          Math.round(sy + foot.footFromCentre - (foot.shadowInsetPx || 0)));
        // Turn with the prop about its own ground anchor, so the tuck-up
        // inset stays screen-up instead of swinging below the art.
        s._huAnchor = Render.objectGroundAnchor(item._appearance, scene.textures, { x: sx, y: sy });
        // The shadow of an arriving prop fades in with it.
        s.setAlpha(s.alpha * Render.arrivalAlpha(o, dx, dy, nowMs, arrivalInnerM));
        return;
      }
      const shadow = Render.buildingShadow(item._appearance, scene.textures, { x: sx, y: sy });
      seatShadow(s, 'building', shadow.width, shadow.x, shadow.y, shadow.height);
      // Keep the tucked-up offset in screen space as the building turns.
      s._huAnchor = shadow.anchor;
      s.setAlpha(s.alpha * Render.arrivalAlpha(o, dx, dy, nowMs, arrivalInnerM));
    });
  }
  // Turrets keep a separate reusable pool inside the shared world layer.
  const { box: bodyBox, view: fadeView } = Render.headingFadeView(scene, playerScreenBox(scene));
  const playerDepth = scene.playerWorldContainer?.depth ?? Infinity;
  const playerBuilding = Render.playerBuildingKey(scene);
  scene._objectsCoverPlayer = false;
  const coverCheck = (s, appearance) => {
    if (!scene._objectsCoverPlayer && Render.objectCoversPlayer(s, appearance, bodyBox, playerDepth, fadeView,
      !!playerBuilding && playerBuilding !== scene.save?.starterShopId
        && (s._staticObject?.id === playerBuilding || s._staticObject?.castle === playerBuilding))) {
      scene._objectsCoverPlayer = true;
    }
  };
  const configureObject = (s, item) => {
    const { o, dx, dy } = item;
    const { x: sx, y: sy } = chasmAt.get(o) || project(dx, dy);
    setWorldDepth(s, item._z ?? 0);    // screen-row z-order (see the z-order pass)
    // Shiny trees, marked wrecks, blessed sites and Magic Hammer buildings.
    const shinyBuilding = Render.buildingShines(scene.save, o);
    Render.setShine(s, (isTreeLike(o.kind) && isShiny(o.id, SHINY_RATE.tree)) || shinyBuilding, o.id, !shinyBuilding);
    // No art (a kind with no RENDER_SPEC row) hides the slot too: a pooled
    // sprite keeps its last texture, so returning early drew whatever the
    // slot held before — surface houses floating in a cave after a descent.
    const appearance = item._appearance;
    if (!appearance || !appearance.visible) { s.setVisible(false); return; }
    const { spec, texKey, frameVal, scl, origin, scaleYMul, dxPx, dyPx } = appearance;
    setTextureIfDifferent(s, texKey);
    // An absent frame leaves the texture's default frame untouched, while a
    // frame function returning undefined still explicitly selects that frame.
    if (spec.frame !== undefined && s.frame.name !== frameVal) s.setFrame(frameVal);
    const tint = Render.spriteTint(o, scene, texKey);
    s.setOrigin(origin[0], origin[1])
     .setScale(scl, scl * scaleYMul)
     .setPosition(Math.round(sx) + dxPx, Math.round(sy) + dyPx)
     .setTint(tint);
    // An object put down inside the view fades in (Render.arrivalAlpha).
    s.setAlpha(Render.arrivalAlpha(o, dx, dy, nowMs, arrivalInnerM));
    // Per-kind post-config hook — runs AFTER the pool's identity reset and
    // the tint, so hooks can override the ordinary appearance.
    if (typeof spec.after === 'function') spec.after(s, o, scene, appearancePass);
    if (o.kind === 'chest' && typeof ExplosiveBarrels !== 'undefined') {
      const barrelTint = ExplosiveBarrels.tint(scene, o);
      if (barrelTint != null) s.setTint(barrelTint);
    }
    Render.applyWorkImpact(s, Render.workImpactPose(scene._workProgress, o, performance.now()),
      Math.round(sx), Math.round(sy) + (appearance.foot?.footFromCentre ?? dyPx));
    s._huAnchor = Render.objectGroundAnchor(appearance, scene.textures, { x: sx, y: sy });
    s._staticObject = o;
    s._staticAppearance = appearance;
    // Glow treats every translucent body pixel as an outside edge and fills
    // it gold. Keep the sweep, but suspend the rim on translucent art.
    if (s._shinyGlowFx) s._shinyGlowFx.active = s.alpha >= 1;
    coverCheck(s, appearance);
    s._staticHadWork = !!scene._workProgress;
  };
  const reuseStaticObject = (s, item) => {
    if (typeof ExplosiveBarrels !== 'undefined' && ExplosiveBarrels.fuse(scene,item.o)) return false;
    // A fading arrival is reconfigured every frame until it is whole.
    if (!scene._boot_still || !item._appearanceStable || scene._workProgress || s._staticHadWork
        || s._staticObject !== item.o || s._staticAppearance !== item._appearance || Render.arriving(item.o)) return false;
    setWorldDepth(s, item._z ?? 0);
    // Body animation/height can change while cached scenery stands still.
    coverCheck(s, item._appearance);
    return true;
  };
  // Heading-up draws connected walls and hedges as ground-attached prisms in
  // the building background; their sprite slots stay empty this frame.
  const prismDrawn = Render.drawConnectedWallPrisms(scene, filteredObj, plantedList, connectedArt);
  for (const item of grassPrisms) prismDrawn.add(item);
  for (const item of lowPolyProps) prismDrawn.add(item);
  for (const item of roadSignMeshes) prismDrawn.add(item);
  const towerList = filteredObj.filter(({ o }) => o.kind === 'tower' && o.castle !== scene.save?.starterShopId);
  const nonTowerObj = (filteredObj.some(({ o }) => o.kind === 'tower') || prismDrawn.size)
    ? filteredObj.filter(it => it.o.kind !== 'tower' && !prismDrawn.has(it)) : filteredObj;
  const objectReuse = scene._boot_still ? reuseStaticObject : undefined;
  Render.renderPool(scene, scene.objectPool, scene.objectsContainer, nonTowerObj,
    configureObject, undefined, objectReuse);
  // Clear any retained legacy sprites; castle towers are generated geometry.
  Render.renderPool(scene, scene.towerPool, scene.towerContainer, [], configureObject);
  // ── Ripe fruit ────────────────────────────────────────────────────────────
  // A bearing fruit tree wears its fruit: the same icon the fruit carries in
  // the inventory, drawn as its own small sprite on the tree's canopy. The
  // tree stays mature after picking, flowers before the next harvest, and
  // returns to its green canopy when ripe; fruit reads at a glance.
  // Every number here came off the tree sprite itself in the `after` hook
  // above (crown from SpriteLayout.CROWN_BOUNDS, scale and depth from the
  // sprite) — nothing about the fruit is placed by hand.
  Render.renderPool(scene, scene.fruitPool, scene.objectsContainer, fruitList, (s, item) => {
    setTextureIfDifferent(s, item.key);
    if (s.frame.name !== item.frame) s.setFrame(item.frame);
    s.setOrigin(0.5, 0.5)
     .setScale(item.scale)
     .setPosition(item.x, item.y);
    setWorldDepth(s, item.depth);
    s.setAlpha(item.treeSprite.alpha);
    s._huAnchor = item.treeSprite._huAnchor;
  });
  // Every unrestored turret flies the square skull flag. Restoring the
  // castle replaces them with the player's existing single flagPost banner.
  //
  // Flags seat only on generated crowns and inherit their turret's ground depth.
  const flagList = Render.castleFlagItems(scene, towerList, project);
  Render.renderPool(scene, scene.castleFlagPool, scene.towerContainer, flagList, (s, item) => {
    const seat = item._castleFlagSeat;
    const towerH = seat.height;
    const x = seat.x, y = seat.y;
    s._huAnchor = { x, y };
    setTextureIfDifferent(s, Render.castleFlagTexture(scene, item.o));
    setWorldDepth(s, (item._z ?? 0) + 0.1);
    s.setOrigin(0.5, 1)
     .setPosition(Math.round(x), Math.round(y - towerH + 2));
  });

  // POI pads — one rounded, slightly-oversized concrete slab under every
  // pad-bearing chest. The pad image is anchored so its cell centre lines up
  // with the chest's ground point (the slab spills ~10% past the cell).
  // Minor/lowtier POIs (bus stops, intersections, fuel, ATMs, etc.) get a MINI
  // version of the same slab — smaller and dimmer, but still a marked place —
  // instead of skipping it outright. Genuine loose supply crates (o.crate,
  // no poiClass) get no pad at all: they're a transient pickup, not a place.
  // Neither does a generated loot barrel (o.barrel, no poiClass — a house
  // barrel on a Small-street verge, industrial salvage, a gang's stack): it
  // is smashed for its loot and stands for no real place, so it carries no
  // "a place lives here" slab. A bin POI (waste_basket / recycling, loot.js
  // isPoiBarrel) wears the FULL pad (padShapeKeyForPoi): there is an OSM
  // place behind it, and the pad is what tells it from a generated barrel.
  // Pads persist even when the chest is opened — only the chest itself disappears.
  const padList = [];
  for (const item of objList) {
    const { o, dx, dy } = item;
    if (Render.hasShrineFooting(o)) {
      padList.push({ o, dx, dy, texKey: 'pad_shrine', shrine: true });
      continue;
    }
    if (o.kind !== 'chest') continue;
    // Produce/food stands render their own 80×80 stall structure — a concrete
    // slab poking out from under the stall reads wrong, so they skip the pad.
    // A macro stall (loot.js macroFor) is a building-front drawn the same way.
    if (produceStandFor(o) || macroFor(o)) continue;
    const shapeKey = padShapeKeyForPoi(o.poiClass);
    if (!shapeKey) {
      if (o.crate || o.barrel) continue;
      padList.push({ o, dx, dy, texKey: 'pad_round1', shape: PAD_SHAPES.round1, mini: true });
      continue;
    }
    const shape = PAD_SHAPES[shapeKey];
    if (!shape) continue;
    padList.push({ o, dx, dy, texKey: `pad_${shapeKey}`, shape });
  }
  // ── Traps ─────────────────────────────────────────────────────────────────
  // One sprite per trap, centred on its cell, scale 1 — both textures are
  // baked exactly one cell square (textures.js TRAP_PX), so the mark lands on
  // the cell it belongs to and cannot spill onto a neighbour. No seat pass and
  // no shadow: these lie flat ON the ground, they don't stand up off it.
  // Drawn into trapContainer, which sits under the sprites AND under the
  // lightmap — a hidden trap in an unlit cave cell is genuinely unlit, which
  // is the difference between the two halves of this feature.
  if (scene.trapPool && scene.trapContainer) {
    Render.renderPool(scene, scene.trapPool, scene.trapContainer, trapList, (s, item) => {
      const { dx, dy, sprung, tint } = item;
      const { x: sx, y: sy } = project(dx, dy);
      setTextureIfDifferent(s, sprung ? 'trap_open' : 'trap_hidden');
      s.setOrigin(0.5, 0.5).setPosition(Math.round(sx), Math.round(sy));
      if (tint != null) s.setTint(tint);
    });
  }

  // No POI "ping" ring here: a live POI is a LIGHT (kind 'poi' in src/lighting.js),
  // offered to the lightmap from the tile scan above.
  Render.renderPool(scene, scene.padPool, scene.padContainer, padList, (s, item) => {
    const { o, dx, dy, texKey, shape, mini, shrine } = item;
    const { x: sx, y: sy } = project(dx, dy);
    setTextureIfDifferent(s, texKey);
    if (shrine) {
      s.setOrigin(0.5, 0.5).setScale(CELL_PX / SHRINE_PAD.sizePx)
        .setPosition(Math.round(sx), Math.round(sy)).setAlpha(1).clearTint();
      // The plinth is drawn for a south camera (its masonry face at the
      // bottom), so heading-up turns it back about its cell centre like a
      // contact shadow; the anchor is the opt-in (HeadingUp._preRender).
      s._huAnchor = { x: Math.round(sx), y: Math.round(sy) };
      return;
    }
    s._huAnchor = null;
    // Origin = the chest cell's centre within the pad image, so that the
    // pad's chest cell sits exactly at the chest's ground point (sx, sy).
    const [cc, cr] = shape.chest;
    s.setOrigin((cc + 0.5) / shape.cols, (cr + 0.5) / shape.rows)
     .setScale(mini ? POI_PAD_MINI_SCALE : 1)
     .setPosition(Math.round(sx), Math.round(sy));
    // Pads persist even when the chest is opened — only the chest sprite
    // disappears. The pad always renders (objList includes opened chests).
    // 0.55 — the slab is a backdrop for the POI, so it lets the terrain it
    // sits on read through rather than stamping an opaque disc over it. Minis
    // sit a touch dimmer still (0.42), reading as a lesser landmark rather
    // than competing with a full POI's pad.
    s.setAlpha(mini ? 0.42 : 0.55);
    // Electric light blue — a punchier, more saturated tint than the baked
    // near-white texture (UI_TREASURE) carries on its own, so the pad reads
    // as an energised landmark rather than a plain grey slab. The texture is
    // near-white, so a multiply tint lands almost exactly on this hue.
    s.setTint(POI_PAD_TINT);
  });

  // POI name labels above chests, in the map text family (LABEL_STYLES.poi):
  // pale glyphs outlined in near-black with a soft drop shadow, floating
  // straight over the map (the same as crate labels and house shop-signs).
  // A named POI takes the family's blue-tinted ink ("this is a place"), a
  // loose supply crate plain white. Fallback labels (unnamed POIs) render
  // smaller, with tighter padding, so they read as secondary descriptors.
  // One player box for every label pass below (chest names, shop signs, the
  // open/busy plaque) — they all fade where they'd cover the character.
  const _playerBox = playerScreenBox(scene);
  // Labels persist even on opened chests so the player can still read what the place is.
  const chestLabels = objList.filter(({ o }) =>
    (o.kind === 'chest' || o.kind === 'grove_shrine') && (o.name || POI_CLASS_FALLBACK[o.poiClass]));
  Render.renderPool(scene, scene.chestLabelPool, scene.labelContainer, chestLabels, (tx, item) => {
    const { o, dx, dy } = item;
    const { x: sx, y: sy } = project(dx, dy);
    // Named POIs get their rusticified name; unnamed POIs fall back to a
    // class-based descriptor in brackets (e.g. "(Chapel)", "(Tourney Grounds)").
    const isFallback = !o.name;
    // A named macro stall (loot.js macroFor — an inn, a chapel, …) reads as
    // two lines: what it IS (Macros.KIND_DIALOG's label, the word its dialog
    // opens under) and, on the next line with no gap, the place's own name.
    const mac = isFallback ? null : macroFor(o);
    const macLabel = mac && typeof Macros !== 'undefined' ? Macros.stallLabel(mac.kind, o) : null;
    const label = isFallback
      ? `(${POI_CLASS_FALLBACK[o.poiClass]})`
      : (macLabel ? `${macLabel}\n${boothPlaceLabel(o.name)}` : rusticifyName(o.name));
    // Anchored just BELOW the chest sprite: chests and crates are seated centred
    // in their cell, so their art runs to about sy + 12. Crates are smaller, so
    // they need less clearance.
    const labelY = sy + (o.kind === 'chest' && chestLook(o).box ? 13 : 16);
    // Switch font size + padding live: fallback labels are smaller. Done
    // BEFORE the layout below, which measures the rendered text.
    tx.setText(label);
    tx.setFontSize(isFallback ? 8 : 10);
    setPaddingOnce(tx, isFallback ? 'f' : 'n', isFallback ? 2 : 3, isFallback ? 1 : 2);
    // No space between a stall's two lines: Phaser counts the stroke into
    // each line's height, so the spacing takes it back out.
    setLineSpacingOnce(tx, -LABEL_STROKE_W);
    // POI names hang VERTICALLY, reading bottom-to-top up the right-hand side of
    // the chest; every other label is horizontal, so on a dense block the POI
    // names, shop signs and crate labels stay distinguishable and cost no
    // horizontal room. Supply crates stay horizontal (transient pickups, one short
    // word). The test is `o.crate`, NOT chestLook().box: that is also true for
    // every tier-1 POI (an ATM, a bike rack) because they borrow the box SPRITE,
    // but those are places and their names belong with the other POI names.
    // The pool is shared, so BOTH branches set the origin every frame (the
    // slot's angle was reset with the rest of its identity).
    const vertical = !o.crate;
    if (vertical) {
      // origin (0, 0.5) + a -90° turn: the run starts at the anchor and
      // climbs, centred on the anchor's x. Anchor at the sprite's foot, one
      // half-cell right of centre, so the glyphs clear the chest art.
      tx.setRotation(-Math.PI / 2).setOrigin(0, 0.5);
      // Clamp with the label's HEIGHT — that's its on-screen width once
      // turned — so a name near the canvas edge still sits fully inside it.
      tx.setPosition(Math.round(clampTextX(sx + CELL_PX * 0.5, tx.height, CANVAS_W)),
                     Math.round(sy + 14));
    } else {
      tx.setOrigin(0.5, 0);
      // Clamp x to the canvas: origin-0.5 text at the raw sx ran off the edge,
      // so long labels were sliced on every viewport size.
      tx.setPosition(Math.round(clampTextX(sx, tx.width, CANVAS_W)), Math.round(labelY));
    }
    // Same treatment either way (the family's stroke and shadow were set at
    // creation, labelFactory); only the ink differs (blue-tinted for any POI,
    // plain white for a genuine loose supply crate; same `o.crate` test as the
    // orientation branch above). The pool is shared and a pooled slot may have
    // just drawn the other kind, so set it every frame.
    setColorOnce(tx, o.crate ? CRATE_LABEL_INK : LABEL_INK);
    // POI_LABEL_ALPHA EXCEPT where the label would cover the player; opened chests
    // keep their label legible (the chest sprite carries the opened state).
    fadeLabelOverPlayer(tx, _playerBox, POI_LABEL_ALPHA);
  }, labelFactory('poi'));

  // House signs under the doorstep. A ranked or themed building hangs a
  // tier-coloured plate (Render.drawShopPlate, below); every other sign is
  // the map text family (LABEL_STYLES.sign) floating over the building art,
  // its lettering in the role's ink (_houseSignInk).
  // Home labels as "Home". Shops.shopLabel() returns null for
  // non-shopType houses, so it is wrapped here to handle the starter case.
  // Display labels for the role-keyed shop signs come from Shops.roleLabel, the
  // one table app.js's restoration card and offer titles read too, so the sign
  // over a shop and the words inside its modal can't drift apart.
  //
  // A themed shop's sign follows its LINE (scene.shopLine): "Potion Shop". The
  // trader's sign follows its OFFER ("Rockfruit Trader" — scene.traderGoodsName
  // reads the same seeded pick the barter modal hands over). No sign carries a
  // street-address numeral.
  const _roleLabel = (role, o) => Shops.roleLabel(role,
    role === 'shop' && typeof scene.shopLine === 'function' ? scene.shopLine(o).theme : null,
    role === 'trader' && typeof scene.traderGoodsName === 'function' ? scene.traderGoodsName(o) : null);
  // Home's sign types itself out once a session (HomeArea.INTRO.labelCharMs):
  // hidden while a new game's opening shot still waits on Home, started on
  // the first frame after that.
  const _homeSignTyped = (full) => {
    if (scene._homeSignT0 == null) {
      if (scene._homeIntro?.phase === 'wait') return '';
      scene._homeSignT0 = performance.now();
    }
    const n = Math.floor((performance.now() - scene._homeSignT0) / HomeArea.INTRO.labelCharMs);
    return n >= full.length ? full : full.slice(0, n);
  };
  const _houseSignText = (o) => {
    const hiveLabel = Render.hiveLabel(o, scene);
    if (hiveLabel) return hiveLabel;
    const role = _houseRole(o);
    // Wrecks have no sign - their identity is hidden until the player
    // restores them. The owner then returns the correct shop / house role.
    if (role === 'wreck') return null;
    if (role === 'fort' && o.id === Delivery.fortId(scene.save)) return 'Delivery Fort';
    // Home names its luxury rank, never the score: "Home (Homely)".
    if (role === 'trailer') return `${Shops.BUILDING_LABEL.trailer} (${MemoryStory.luxuryRank(Furniture.luxuryOf(scene.save, o.id))})`;
    if (role === 'wizard') return Shops.TOWER_LABEL[MemoryStory.towerAccess(scene.save, o)];
    // The settled role the player picked at the wreck (blacksmith / trader /
    // shop / turret / wizard).
    const ordinary = role === 'plain' || role === 'fort';
    const label = ordinary ? null : _roleLabel(role, o);
    if (label) return label;
    // No specialty? Still give the building a label (Shops.BUILDING_LABEL by
    // tier) so the map reads as a populated street instead of rows of
    // anonymous huts. Plain residential — the delivery callout (wishlist
    // icons while hungry, a happy face once fed) is drawn by the DOM
    // produce-sign overlay below, not as emoji text; a host gets no "House".
    if (o.tier === 9 && _houseIsHost(o)) return null;   // the roof bubble handles it
    return Shops.BUILDING_LABEL[o.tier] || null;
  };
  // What a trader asks and gives right now, as two trade pieces — the same
  // offer its barter modal opens with (scene.peekOrBuildTraderOffer, or the
  // gear swap). Re-read once a second per house: the offer walks the bag.
  const _traderCache = scene._traderDealCache || (scene._traderDealCache = new Map());
  const _traderDeal = (o) => {
    if (typeof scene.peekOrBuildTraderOffer !== 'function') return null;
    const now = performance.now();
    let c = _traderCache.get(o.id);
    if (!c || now - c.at > 1000) {
      const offer = scene.peekOrBuildTraderOffer(o);
      const deal = !offer ? null : offer.gearSwap
        ? { ask: offer.give, give: offer.get }
        : { ask: { kind: 'item', id: offer.askId, qty: offer.askQty }, give: { kind: 'item', id: offer.giveId } };
      _traderCache.set(o.id, c = { at: now, deal });
    }
    return c.deal;
  };
  // True if this house is a residential delivery host — a plain tier-9 home
  // (not a wreck, the player's own home, the starter smithy or any specialty
  // shop) that asks for produce bundles. Hosts always show a
  // roof callout: a wishlist while hungry, a happy face once fed (for good).
  const _houseIsHost = (o) => {
    if (!o || o.kind !== 'house' || o.tier !== 9) return false;
    if (_houseRole(o) !== 'plain') return false;                          // wreck, Home or storefront
    const wanted = (typeof scene.wantedProduce === 'function') ? scene.wantedProduce(o) : [];
    return wanted.length > 0;
  };
  // Has this host ever been fed (so it shows a happy face, not a wishlist)?
  // One delivery per house — it stays happy for good (Delivery.isSatisfied).
  const _houseSatisfied = (o) =>
    (typeof scene.isHouseSatisfied === 'function') && scene.isHouseSatisfied(o);
  // `wide` entries are buildings whose centroid sits outside the viewport
  // (kept in the list so their roof still draws — see the cull pad). Their
  // signs and pips are dropped: clampTextX would pin the label to the screen
  // edge with no building under it.
  const shopHouses = filteredObj.filter(({ o, wide }) => !wide && o.kind === 'house' && _houseSignText(o));
  // A ranked building (a shop, smithy or trader with a tier) and a themed
  // shop hang ONE sign: a plate in the tier's colour carrying its symbol
  // (owner, Oct 2026). Everything else keeps the floating outlined lettering.
  const plates = [], plain = [];
  for (const item of shopHouses) {
    // A mounted facade board does not replace this: the floating plate over
    // the roof still names the shop from down the street (owner, Oct 2026).
    const role = _houseRole(item.o);
    // A trader with a deal on shows it as its barter bubble (the DOM pass
    // below) instead of any board.
    if (role === 'trader' && _traderDeal(item.o)) continue;
    const badge = Render.shopTierBadge(scene, item.o, role);
    const theme = Render.shopSignTheme(scene, item.o, role);
    const glyph = Render.shopSignGlyph(theme, role);
    (badge || theme ? plates : plain).push(badge || theme ? { ...item, badge, glyph, theme } : item);
  }
  // Inside Home the roof is off and the lighting mask darkens everything
  // past its walls: the sign rises out of the room into that dark, just
  // above the lit silhouette's top (Lighting.indoorTopPx).
  const homeInterior = scene.homeInterior?.() || null;
  const indoorTop = homeInterior && typeof Lighting !== 'undefined' && Lighting.indoorTopPx
    ? Lighting.indoorTopPx(scene, homeInterior, pWorldX, pWorldY) : null;
  Render.renderPool(scene, scene.shopLabelPool, scene.labelContainer, plain, (tx, item) => {
    const { o, dx, dy } = item;
    const { x: px, y: py } = project(dx, dy);
    const mid = _houseArtMidPx(o);
    const sx = px + mid.x, sy = py + mid.y;
    // The label TOP hangs 12px below the art's middle (origin [0.5, 0], so
    // position y = label top): across the building's lower front, by its door.
    const full = _houseSignText(o);
    const home = _houseRole(o) === 'trailer';
    const typed = home ? _homeSignTyped(full) : full;
    setColorOnce(tx, _lighten30(_houseSignInk(o, _houseRole(o))));
    tx.setText(full);
    // Home's sign rides over the roof: the player starts in its doorway,
    // where a sign across the lower front would sit under them and fade out.
    // Over the drawn top on the low-poly path (_houseArtH reads the model's
    // height); HomeArea.HOUSE.signLiftPx above the footprint's centre when
    // the house is prisms, which have no art height.
    const nudge = home ? HomeArea.SIGN_NUDGE_PX : { x: 0, y: 0 };
    const homeLift = home ? (_houseArtH(o) ? _houseArtH(o) / 2 : HomeArea.HOUSE.signLiftPx) : 0;
    const top = home && indoorTop !== null && o.id === scene.save?.starterShopId
      ? Math.round(indoorTop - tx.height - HomeArea.INDOOR_SIGN_GAP_PX)
      : home ? Math.round(sy - homeLift - tx.height + nudge.y) : Math.round(sy) + 12;
    if (typed === full) {
      tx.setPosition(Math.round(clampTextX(sx + nudge.x, tx.width, CANVAS_W)), top);
    } else {
      // Typing out: the letters land where the whole sign will stand, so the
      // line grows rightward from its final left edge instead of re-centring.
      const left = clampTextX(sx + nudge.x, tx.width, CANVAS_W) - tx.width / 2;
      tx.setText(typed);
      tx.setPosition(Math.round(left + tx.width / 2), top);
    }
    fadeLabelOverPlayer(tx, _playerBox);
  }, labelFactory('sign'));

  // Smoke wisping off cold firepits (HomeArea.FIREPIT_SMOKE): soft
  // puffs that rise, sway and fade, each a fraction of a period behind the
  // last. In the fx layer (masked to the map, under the fog); none under
  // reduced motion.
  {
    // Smoking chimneys (BuildingLowPoly.ROLES[role].smoke) puff the same way
    // from their projected mouths.
    const chimneys = typeof BuildingLowPoly !== 'undefined' && BuildingLowPoly.smokeMouths ? BuildingLowPoly.smokeMouths(scene) : [];
    let g = scene.firepitSmokeGfx;
    if (!g && (firepitList.length || chimneys.length) && scene.fxContainer) {
      g = scene.firepitSmokeGfx = scene.add.graphics();
      scene.fxContainer.add(g);
    }
    if (g) {
      g.clear();
      const S = HomeArea.FIREPIT_SMOKE, now = performance.now();
      const sources = firepitList.map(({ dx, dy }) => ({ ...project(dx, dy), alpha: 1 })).concat(chimneys);
      if (!scene._reducedMotion) for (const { x, y, alpha } of sources) {
        const turn = typeof HeadingUp !== 'undefined' ? HeadingUp.angle(scene) : 0;
        if (turn) g.save().translateCanvas(x, y).rotateCanvas(-turn).translateCanvas(-x, -y);
        for (let i = 0; i < S.puffs; i++) {
          const k = (now / S.periodMs + i / S.puffs) % 1;
          const a = S.alpha * alpha * Math.sin(Math.PI * k) / 2;
          const r = S.radiusPx[0] + (S.radiusPx[1] - S.radiusPx[0]) * k;
          const px = x + Math.sin(k * 2 * Math.PI + i * 1.7) * S.swayPx + k * 2, py = y - 2 - k * S.risePx;
          // A soft rim and a denser core, so a puff reads as smoke, not a bubble.
          g.fillStyle(S.color, a);
          g.fillCircle(px, py, r);
          g.fillCircle(px + r * 0.3, py - r * 0.2, r * 0.6);
        }
        if (turn) g.restore();
      }
    }
  }
  // The plate's lettering — a name only where there is no symbol. Laid out
  // first (Text measures itself), the plate drawn round it afterwards; the
  // tier shows only as the board's colour.
  const plateNames = scene.shopPlateNamePool || (scene.shopPlateNamePool = []);
  Render.renderPool(scene, plateNames, scene.labelContainer, plates.filter((p) => !p.glyph), (tx, item) => {
    // Capitals, a word to a line.
    tx.setText(_houseSignText(item.o).toUpperCase().split(' ').join('\n'));
    setLineSpacingOnce(tx, SHOP_PLATE.lineSpacing);
    item.name = tx;
  }, labelFactory('plate'));
  let gfx = scene.shopPlateGfx;
  if (!gfx) {
    gfx = scene.shopPlateGfx = scene.add.graphics();
    scene.labelContainer.addAt(gfx, 0);   // under every label's lettering
  }
  gfx.clear();
  for (const item of plates) {
    // The roof's middle sits a fraction of the art's height above the art's
    // middle (_houseArtMidPx).
    const { x, y } = project(item.dx, item.dy);
    const mid = _houseArtMidPx(item.o);
    const dy = (!item.theme && Render.ROLE_SIGN_ICONS[_houseRole(item.o)]?.dy) || 0;
    const anchor = Render.objectGroundAnchor(item._appearance, scene.textures, { x, y });
    const turn = typeof HeadingUp !== 'undefined' ? HeadingUp.angle(scene) : 0;
    // The board is batched Graphics, while its name is a pooled Text. Apply
    // the same pivot to each board's commands that prerender applies to text.
    if (turn) gfx.save().translateCanvas(anchor.x, anchor.y).rotateCanvas(-turn).translateCanvas(-anchor.x, -anchor.y);
    Render.drawShopPlate(gfx, item, { x: x + mid.x, y: y + mid.y - SHOP_PLATE.roof * _houseArtH(item.o) + dy }, _playerBox, CANVAS_W);
    if (turn) gfx.restore();
  }

  // Residential delivery plaques use real
  // item ICONS instead of emoji text. Uses the same mechanism as flashLoot's
  // loot icon: pooled <div>s appended to <body> (NOT #game, whose CSS
  // transform would become the containing block for position:fixed) and
  // projected over each house foot every frame against #game's scaled rect.
  // Icon contents are (re)built only when a house's wishlist or the display
  // scale changes; thereafter we just reposition. Cheap per frame.
  {
    const gameEl = document.getElementById('game');
    scene._produceSignPool = scene._produceSignPool || [];
    const pool = scene._produceSignPool;
    // Remove the DOM nodes when the scene tears down (Phaser pools die with
    // the scene, but these live in <body>, so clean them up explicitly).
    if (gameEl && !scene._produceSignCleanup) {
      scene._produceSignCleanup = true;
      // Reset the guard on teardown so the listeners re-register if the scene
      // is soft-restarted (otherwise it would leak its <body> overlays).
      const drop = () => { for (const s of pool) s.el && s.el.remove(); pool.length = 0; scene._produceSignCleanup = false; };
      scene.events.once('shutdown', drop);
      scene.events.once('destroy', drop);
    }
    // While a full-screen dialog is open, suppress the wishlist callouts. They
    // live in <body> (z-index 4), but modals are appended inside #game, whose CSS
    // transform makes a stacking context, so a modal's internal z-index can NOT
    // paint over a positive-z-index body child. Skipping the build loop leaves psi
    // at 0, so the hide-tail below collapses the whole pool. Share the modal gate
    // with the HUD so safety cards and future dialogs count too.
    const dialogOpen = document.body.classList.contains('modal-open');
    let psi = 0;
    const gameRect = (gameEl && !dialogOpen) ? gameScreenRect() : null;
    if (gameRect) {
      const rect = gameRect;
      const scale = rect.width / W;            // uniform CSS scale (W = game px width)
      const ICON_GAME = 16;                    // per-icon side in game px (callout bubble)
      const sizePx = Math.max(8, Math.round(ICON_GAME * scale));  // displayed px
      // A toast is canvas text and the callouts are <body> elements over the
      // canvas, so no depth can put the message in front of a bubble. A bubble stands
      // down while a live toast overlaps it. Rects are game px (toast getBounds),
      // the bubble's from its CSS box ÷ scale.
      const toastRects = (scene._liveToasts || [])
        .filter((t) => t && t.scene && t.active !== false && t.alpha > 0.05)
        .map((t) => {
          const box = t.getBounds();
          if (typeof HeadingUp === 'undefined' || !HeadingUp.active(scene) || t._huUI !== undefined
              || (!t._huAnchor && !HeadingUp._inMap(scene, t.x, t.y))) return box;
          const anchor = t._huAnchor || t;
          const p = HeadingUp.toOverlayPt(scene, anchor.x, anchor.y), z = scene.mapZoom || 1;
          const dx = p.x + (t.x - anchor.x) * z - t.x;
          const dy = p.y + (t.y - anchor.y) * z - t.y;
          return { left: box.left + dx, right: box.right + dx,
            top: box.top + dy, bottom: box.bottom + dy };
        });
      for (const it of filteredObj) {
        // Every delivery host gets a roof callout: the wishlist of produce icons
        // while hungry, a smiling face once a bundle is delivered. (A shop's
        // line glyph is on its canvas plate, drawShopPlate.)
        // A trader's barter bubble — what it wants → what it gives — is the
        // same callout in a different hide: dark wood with a gold rim, so it
        // can't be mistaken for a house's white quest bubble.
        if (it.wide || it.o.kind !== 'house') continue;
        const deal = _houseRole(it.o) === 'trader' ? _traderDeal(it.o) : null;
        const resident = Render.residentPlaque(scene, it.o);
        if (!deal && !resident && !_houseIsHost(it.o)) continue;
        const happy = !deal && _houseSatisfied(it.o);
        const wanted = deal || resident || happy ? null : scene.wantedProduce(it.o);
        const look = deal ? TRADER_BUBBLE : QUEST_BUBBLE;
        const anchor = project(it.dx, it.dy);
        const mid = _houseArtMidPx(it.o);   // the bubble floats off the art's middle
        let sx = anchor.x + mid.x, sy = anchor.y + mid.y;
        // A resident's oval board sits on the front facade; errands retain
        // their floating roof bubble and tail.
        let signY = resident ? _houseArtH(it.o) * 0.22 : -18;
        if (typeof HeadingUp !== 'undefined' && HeadingUp.active(scene)) {
          const foot = Render.objectGroundAnchor(it._appearance, scene.textures, anchor);
          const drawn = HeadingUp.toOverlayPt(scene, foot.x, foot.y);
          const z = scene.mapZoom || 1;
          sx = drawn.x + (sx - foot.x) * z;
          // Keep the bubble's own 18px gap unscaled, matching its DOM size.
          sy = drawn.y + (sy - foot.y) * z;
          if (resident) signY *= z;
          if (Math.hypot(sx - scene.viewCenterX, sy + signY - scene.viewCenterY) > scene.viewSize / 2 - 8) continue;
        }
        let slot = pool[psi];
        if (!slot) {
          const el = document.createElement('div');
          el.className = 'delivery-callout';
          // White rounded callout — a little speech bubble that floats above the
          // house roof. The downward
          // tail is a separate child triangle added during the icon rebuild.
          el.style.cssText = 'position:fixed;left:0;top:0;display:flex;gap:3px;'
            + 'align-items:center;padding:3px 5px;border-radius:7px;'
            + 'box-shadow:0 1px 3px rgba(0,0,0,0.4);'
            + 'pointer-events:none;z-index:4;will-change:transform;';
          document.body.appendChild(el);
          slot = { el, key: null };
          pool.push(slot);
        }
        // Rebuild contents only when the wishlist / happy state / icon size
        // changes — the produce set is memoized per house, so this is normally
        // a no-op. The 'happy' sentinel in the key flips the bubble on delivery.
        const pieceKey = (p) => [p.kind, p.id || p.slot, p.tier, p.qty].join(':');
        const facePx = Math.max(12, Math.round(Render.RESIDENT_PLAQUE.size * scale));
        const key = it.o.id + '|' + (resident ? 'resident>' + resident.id + '>' + resident.portrait
          : deal ? 'trade>' + pieceKey(deal.ask) + '>' + pieceKey(deal.give)
          : happy ? 'happy' : wanted.join(',')) + '|' + sizePx;
        if (slot.key !== key) {
          slot.el.replaceChildren();
          slot.el.className = resident ? 'delivery-callout resident-plaque' : 'delivery-callout';
          slot.el.setAttribute('aria-label', resident ? `${resident.name}'s home` : deal ? 'Trader barter' : 'House delivery');
          slot.el.style.background = resident ? Render.RESIDENT_PLAQUE.fill : look.fill;
          slot.el.style.border = resident ? `2px solid ${Render.RESIDENT_PLAQUE.rim}` : look.border;
          slot.el.style.borderRadius = resident ? '45% 45% 8px 8px' : '7px';
          if (resident) {
            const face = document.createElement('img');
            face.src = resident.portrait;
            face.alt = resident.name;
            face.width = face.height = facePx;
            face.style.cssText = 'display:block;image-rendering:pixelated;border-radius:40% 40% 4px 4px;';
            slot.el.appendChild(face);
          } else if (deal) {
            const piece = (p) => {
              let ic = null;
              if (p.kind === 'item') ic = scene.renderItemIcon ? scene.renderItemIcon(p.id, sizePx, 'block') : null;
              else if (scene.gearIconHTML) {
                ic = document.createElement('span');
                ic.style.cssText = 'display:block;line-height:0;';
                ic.innerHTML = scene.gearIconHTML(p.kind, p.slot, p.tier, sizePx);
              }
              if (!ic || !(p.qty > 1)) return ic;
              // How many the trader asks for, on the icon's corner like a bag stack.
              const wrap = document.createElement('span');
              wrap.style.cssText = 'position:relative;display:block;line-height:0;';
              const n = document.createElement('span');
              n.textContent = String(p.qty);
              n.style.cssText = 'position:absolute;right:-3px;bottom:-3px;line-height:1;'
                + `font:bold ${Math.max(8, Math.round(sizePx * 0.5))}px ${FONT_UI_STACK};`
                + `color:${TRADER_BUBBLE.ink};text-shadow:0 1px 0 #000,1px 0 0 #000,-1px 0 0 #000,0 -1px 0 #000;`;
              wrap.append(ic, n);
              return wrap;
            };
            const arrow = document.createElement('span');
            arrow.style.cssText = 'display:block;line-height:0;';
            arrow.innerHTML = Render.tradeArrowHTML(Math.round(sizePx * 0.75), TRADER_BUBBLE.ink);
            for (const el of [piece(deal.ask), arrow, piece(deal.give)]) if (el) slot.el.appendChild(el);
          } else if (happy) {
            // Smiling face — non-item UI, so emoji is allowed here (see QC §1).
            const face = document.createElement('div');
            face.textContent = '😊';
            face.style.cssText = `font-size:${sizePx}px;line-height:1;`;
            slot.el.appendChild(face);
          } else for (const id of wanted) {
            const ic = scene.renderItemIcon ? scene.renderItemIcon(id, sizePx, 'block') : null;
            if (ic) slot.el.appendChild(ic);
          }
          // Downward tail — a CSS triangle absolutely positioned at the bubble's
          // bottom centre so it points at the house. position:absolute keeps it
          // out of the flex flow, so it doesn't shift the icon row.
          if (!resident) {
            const tail = document.createElement('div');
            tail.style.cssText = 'position:absolute;left:50%;bottom:-5px;width:0;height:0;'
              + 'border-left:5px solid transparent;border-right:5px solid transparent;'
              + `border-top:6px solid ${look.tail};transform:translateX(-50%);`
              + `filter:drop-shadow(0 1px 0 ${look.tailEdge});`;
            slot.el.appendChild(tail);
          }
          slot.key = key;
        }
        // A callout floats ABOVE the house roof: translate(-50%,-100%) anchors
        // it by its bottom-centre at sy-18.
        const px = rect.left + sx * scale;
        const py = rect.top  + (sy + signY) * scale;
        setStyleOnce(slot.el, 'transform', `translate(${Math.round(px)}px, ${Math.round(py)}px) translate(-50%, -100%)`);
        setStyleOnce(slot.el, 'display', 'flex');
        // Box in game px: n icons + 3px gaps, 5px/3px padding, 1px border,
        // 6px tail (CSS px ÷ scale); a barter is two icons and the arrow.
        const n = resident ? Render.RESIDENT_PLAQUE.size / ICON_GAME : deal ? 2.6 : happy ? 1 : Math.max(1, wanted.length);
        const bw = n * ICON_GAME + ((Math.ceil(n) - 1) * 3 + 12) / scale;
        const bh = (resident ? Render.RESIDENT_PLAQUE.size : ICON_GAME) + (resident ? 10 : 14) / scale;
        const bb = sy + signY + (resident ? 0 : 6) / scale;
        const bl = sx - bw / 2, bt = bb - bh;
        const covered = toastRects.some((r) =>
          !(bl + bw <= r.left || bl >= r.right || bb <= r.top || bt >= r.bottom));
        setStyleOnce(slot.el, 'visibility', covered ? 'hidden' : 'visible');
        psi++;
      }
    }
    for (; psi < pool.length; psi++) setStyleOnce(pool[psi].el, 'display', 'none');
  }

  const g = scene.tierGfx;
  g.clear();
  // Attack footprints sit above scenery so cover cannot hide the warning.
  // The same roster radii/angles and locked aim are used by damage resolution.
  for (const { c, dx, dy } of creatureList) {
    const row = EnemyRoster.get(c.kind), now = performance.now();
    if (!row) continue;
    const p = project(dx, dy), aim = c._attackAim;
    const winding = c._attackWindupUntil > now;
    if (winding && aim && ['area', 'blast', 'breath'].includes(row.attackType)) {
      g.lineStyle(2, 0xffdb72, 0.85);
      if (row.attackType === 'breath') {
        const radius = row.range * CELL_PX, half = row.breath.halfAngleRadians;
        g.beginPath(); g.moveTo(p.x, p.y);
        for (let i = 0; i <= 12; i++) {
          const angle = aim.angle - half + 2 * half * i / 12;
          g.lineTo(p.x + Math.cos(angle) * radius, p.y + Math.sin(angle) * radius);
        }
        g.closePath(); g.strokePath();
      } else {
        const radius = (row.attackType === 'area' ? row.area : row.blast).radiusCells * CELL_PX;
        const centre = row.attackType === 'area'
          ? project(dx + aim.x - c.x, dy + aim.y - c.y) : p;
        g.strokeCircle(centre.x, centre.y, radius);
      }
    }
    if (c._lungeWindupUntil > now) {
      const length = row.movement.lungeSpeedMetersPerSecond * row.movement.lungeSeconds / scene.cellM * CELL_PX;
      // Fainter than the attack outlines: a long lane, not a blow landing.
      g.lineStyle(2, 0xffdb72, 0.4);
      g.beginPath(); g.moveTo(p.x, p.y);
      g.lineTo(p.x + Math.cos(c._lungeAngle) * length, p.y + Math.sin(c._lungeAngle) * length);
      g.strokePath();
    }
  }
  // ── Coin drops (ATM / bicycle_parking burst). Walked across the same
  // 3×3-tile neighbourhood as objects/wildplants above. Expired coins
  // (now >= expiresAt) are spliced out of entry.coinDrops here at render time.
  const coinList = [];
  const _coinNow = Date.now();
  forEachLoadedTile(pc.tx, pc.ty, (entry) => {
    if (!entry.coinDrops || entry.coinDrops.length === 0) return;
    // Filter-out expired coins by rewriting the array in place.
    let w = 0;
    for (let r = 0; r < entry.coinDrops.length; r++) {
      const c = entry.coinDrops[r];
      if (c.expiresAt && c.expiresAt <= _coinNow) continue;
      entry.coinDrops[w++] = c;
      const dx = c.x - pWorldX, dy = c.y - pWorldY;
      // View box before the cover ray: Golden Path coins line whole tiles.
      if (!inViewBox(dx, dy, halfM) || Render.coverHidden(scene, c)) continue;
      coinList.push({ c, dx, dy });
    }
    entry.coinDrops.length = w;
  });
  if (scene.coinPool && scene.coinContainer) {
    Render.renderPool(scene, scene.coinPool, scene.coinContainer, coinList, (s, item) => {
      const { c, dx, dy } = item;
      const { x: sx, y: sy } = project(dx, dy);
      const pile = Render.coinPile(c);
      setTextureIfDifferent(s, pile.texture);
      // Native-size coin art stays still: fractional pulsing resamples its rims.
      s.setOrigin(0.5, 0.5)
       .setScale(pile.width / s.width)
       .setPosition(Math.round(sx), Math.round(sy));
    });
  }

  const _plantNow = Date.now();
  const plantCanvasCache = scene._plantCanvasCache || (scene._plantCanvasCache = new Render.PlantCanvasCache(scene));
  plantCanvasCache.begin();
  // The nest bush's swing, degrees; its beat length lives in NEST_BUSH_BEAT.
  const NEST_WIGGLE_DEG = 8;
  // The cells an enemy stands on this frame (the sim bubble's foes — the
  // ones that move at all), so a bush or hedge over one wiggles on its
  // LURK_BUSH_BEAT. Empty, and no per-plant cell lookup, when none are near.
  const foeCells = Render.foeCells(scene);
  const spritePlants = prismDrawn.size ? plantedList.filter(it => !prismDrawn.has(it)) : plantedList;
  Render.renderPool(scene, scene.plantedPool, scene.plantedContainer, spritePlants, (s, item) => {
    const { p, dx, dy } = item;
    const { x: sx, y: sy } = project(dx, dy);
    setWorldDepth(s, item._z ?? 0);    // screen-row z-order (see the z-order pass)
    // A NEST BUSH (items.js isNestBush — the predicate the harvest pays the
    // baby off) WIGGLES: three quick swings, NEST_WIGGLE_DEG either side of
    // upright, swelling and dying over the beat's show (nestBushPhase, once
    // every 10-30 s). Everything else stands at the pool's reset angle, 0.
    let wig = (!p._pickedRemnant && p.wildId != null && isNestBush(p.crop, p.wildId)) ? nestBushPhase(p.wildId, _plantNow, scene._orbReveal?.get(p.wildId)) : -1;
    if (wig < 0 && foeCells.size && p.wildId != null && Render.lurkBush(p)) {
      const cell = worldMetersToAbsCell(scene, p.x, p.y);
      if (foeCells.has(cell.cellIX + '_' + cell.cellIY)) wig = lurkBushPhase(p.wildId, _plantNow);
    }
    if (wig >= 0) s.setAngle(Math.sin(wig * Math.PI * 6) * NEST_WIGGLE_DEG * Math.sin(wig * Math.PI));
    // Wild flora wears its biome's tint; farmed crops and placed rocks render
    // untinted (the pool's reset). A SHINY plant is not tinted: its light
    // (Lighting.KINDS.shiny, offered below with the spark list) and, under
    // WebGL, the shine sweep (Render.setShine) mark it — a gold multiply over
    // green art only ever reads as olive.
    const isShinyFlora = !!(p.wildId && isShiny(p.wildId, SHINY_RATE.flora));
    Render.setShine(s, isShinyFlora, p.wildId);
    // Per-biome flora tint (golden field grass, swampy reeds, …) — the cell's
    // terrain was stamped onto the wildplant at worldgen time (`_biome`). Falls
    // back to no tint (0xffffff) when the biome has no tint for this crop.
    const bt = p.crop === 'rubble' && (p.wildId != null || p.kind === 'wildplant')
      ? mineralRockTint(p)
      : (p.crop !== 'rubble' && typeof BiomeProfiles !== 'undefined' && p._biome != null)
        ? BiomeProfiles.tint(p._biome, p.crop) : null;
    if (bt) s.setTint(bt);
    // Placed rockfruit stones use the produce-icon frame directly (col PRODUCE_COL)
    // rather than the in-world growth art. Stage clamping is skipped.
    if (p._placedRock) {
      const frame = (CROP_ROW['rubble'] ?? 4) * CROPS_SHEET_COLS + PRODUCE_COL;
      setTextureIfDifferent(s, 'crops');
      s.setFrame(frame);
      // Centre on the rock cell (0.5, 0.5): this is the produce icon, not a
      // bottom-weighted seed frame, which the foot-anchor would float ~11px high.
      s.setOrigin(0.5, 0.5).setScale(ROCK_VARIANT_ART.placedScale).setPosition(Math.round(sx), Math.round(sy));
      return;
    }
    const stage = Math.min(MAX_GROWTH_STAGE, p.stage ?? 0);
    const ov = wildplantSprite(p);
    if (ov?.tint != null) s.setTint(ov.tint);
    // Surface longgrass wears a per-sprite winter yellow while live weather is
    // at or below freezing. This never mutates the plant or rebuilds a texture.
    const weatherTint = typeof Weather !== 'undefined' ? Weather.coldGrassTint(scene, p.crop) : null;
    if (weatherTint != null) s.setTint(weatherTint);
    if (ov && ov.custom) {
      // Custom-sheet wildplants. Some are one frame (longgrass, the flowers),
      // others vary per cell (the mushroom's two cave caps), so the same world
      // cell always draws the same art. WHICH frame is items.js' call:
      // wildplantFrame owns both the hash and the crop's declared frame list, so a
      // frame the sheet doesn't carry can't be drawn here (see CROP_SPRITE.shell).
      setTextureIfDifferent(s, ov.texture || ov.sheet);
      s.setFrame(wildplantFrame(p));
    } else if (ov && ov.sheet === 'springcrops') {
      // Spring Crops: col 0 = seed (stage 0), cols 1..4 = growth (4 = mature).
      const frame = ov.row * SPRING_CROPS_COLS + stage;
      setTextureIfDifferent(s, 'springcrops');
      s.setFrame(frame);
    } else {
      const row = CROP_ROW[p.crop] ?? 1;
      // In-world growth uses cols 0..5 of the crop's row.
      const frame = row * CROPS_SHEET_COLS + stage;
      setTextureIfDifferent(s, 'crops');
      s.setFrame(frame);
    }
    // Scale, origin row and seat offsets are the one placement rule the
    // contact shadow reads too (Render.plantPlacement), so neither can drift.
    const placement = Render.plantPlacement(p, ov, wildplantFrame(p), stage, scene);
    s.setOrigin(0.5, placement.oy).setScale(placement.scl).setPosition(Math.round(sx) + placement.dxPx, Math.round(sy) + placement.dyPx);
    // A bush being logged sways about its foot, as a tree under the axe does
    // (the pool reset its rotation before this configure).
    Render.applyWorkImpact(s, Render.workImpactPose(scene._workProgress, p, performance.now()),
      s.x, s.y + (1 - placement.oy) * s.displayHeight);
    // Only still, north-up, unchanged wildplants enter the Canvas row cache.
    // Their data records remain in plantedList, so interaction and contact stay live.
    const cacheable = !!scene._boot_still && !(scene.mapRot || 0) && p.wildId != null && wig < 0
      && !isShinyFlora && weatherTint == null && !scene._workProgress && !s.rotation && !s.flipX && !s.flipY;
    plantCanvasCache.offer(s, item, cacheable);
  });
  for (const band of plantCanvasCache.flush()) setWorldDepth(band.image, band.depth);

  // Growth-timer corner badges: for a watered, still-growing crop, render the
  // minutes-until-next-stage in the top-left of its cell. ✓ when the timer
  // has expired (player just needs to tap to advance). Hidden for wildplants
  // (no watered_t), seeds (stage 0 + unwatered), and mature crops.
  const now = Date.now();
  scene._barrelTimerPool ||= [];
  const barrelTimers = typeof ExplosiveBarrels === 'undefined' ? []
    : filteredObj.filter(({o}) => ExplosiveBarrels.countdown(scene,o) != null);
  Render.renderPool(scene, scene._barrelTimerPool, scene.labelContainer, barrelTimers, (t,{o,dx,dy}) => {
    const {x:sx,y:sy}=project(dx,dy);
    t.setText(String(ExplosiveBarrels.countdown(scene,o)))
      .setPosition(Math.round(sx+5),Math.round(sy-CELL_PX/2)).setAlpha(1);
    setColorOnce(t,'#ffdfaa');
  }, labelFactory('timer'));
  const timerList = plantedList.filter(({ p }) =>
    !p.wildId && (p.stage ?? 0) < MAX_GROWTH_STAGE && p.watered_t);
  Render.renderPool(scene, scene.plantedTimerPool, scene.plantedContainer, timerList, (t, { p, dx, dy }) => {
    const { x: sx, y: sy } = project(dx, dy);
    const remaining = Crops.plantHoldMs(p) - (now - p.watered_t);
    // Largest-unit notation (util.js shortDuration), so the badge carries a unit
    // like every other timer. ✓ once the hold has elapsed (tap to advance).
    const label = remaining <= 0 ? '✓' : shortDuration(remaining);
    // Bottom-right of the tile, inset 1px so the badge sits just inside the
    // cell border (the row's origin is (1, 1)).
    t.setText(label)
     .setPosition(Math.round(sx + CELL_PX / 2), Math.round(sy + CELL_PX / 2))
     .setAlpha(0.8);
    setColorOnce(t, remaining <= 0 ? '#a7ffb0' : '#ffffff');
  }, labelFactory('timer'));

  // Heart overlay — a small 💗 floats above every tame (released_) creature
  // so the player can spot their pets at a glance. Pool is created lazily.
  scene._petHeartPool = scene._petHeartPool || [];
  const PET_HEART_RISE_PX = 16;
  const tameList = creatureList.filter(item => Combat.isTame(item.c));
  Render.renderPool(scene, scene._petHeartPool, scene.creaturesContainer, tameList, (t, { dx, dy }) => {
    const { x: sx, y: sy } = project(dx, dy);
    // Float the heart just above the creature's crown. Tame creatures sit at
    // origin (0.5, 0.9) so anchor.y is roughly the ground; 22 px left a gap
    // of sky between pet and heart (owner's call, Oct 2026: closer).
    t.setText('💗').setPosition(Math.round(sx), Math.round(sy) - PET_HEART_RISE_PX);
  }, labelFactory('heart'));
  Render.drawFlowerStatusMarkers(scene, creatureList, project, now);

  // Creature draw geometry — scale, foot origin and constant float — comes from
  // ONE table, src/sprite_layout.js › CREATURE_ART, which the work-progress wheel
  // reads too (SpriteLayout.creatureWheelDy) and tools/sprite_audit.js checks
  // against the real PNGs, so a rescaled sprite cannot leave its wheel (or its
  // shadow) behind.
  //
  // `foot` is where a creature's ART bottom sits inside its FRAME, as a fraction
  // of frame height. Sheets are padded differently (the slime blob ends at row 21
  // of 32, a cow fills its frame), so a blanket 0.9 floated the slime and sank
  // the cow. A kind with no entry keeps 0.9.
  const SL = (typeof SpriteLayout !== 'undefined') ? SpriteLayout : null;
  const creatureFoot = (SL && SL.creatureFoot) || ((kind) => 0.9);
  // Every kind drawn below has a CREATURE_ART entry (pinned by
  // test/node/creature_wheel.test.js), so the scale is the table's — resolved
  // through SpriteLayout.creatureArt so a GIANT monster draws its base kind's
  // sheet at GIANT_ART_SCALE; the `?? 1` only covers a bare harness with no
  // SpriteLayout loaded.
  const creatureScale = (SL && SL.creatureScale) || ((kind) => 1);
  const creatureInstScale = (SL && SL.creatureInstScale) || ((c) => 1);
  const creatureFloat = (SL && SL.creatureFloat) || ((kind) => 0);
  // WHICH SHEET, HOW MANY FRAMES, AND IN WHAT COLOUR — the same table, for the
  // same reason. Two monster kinds can share one sheet (the cave slime is the
  // surface slime's art), so a per-kind if-else here could disagree with what
  // tools/sprite_audit.js measures. `creatureTint` returns white for art that is
  // already its own colour.
  //
  // A kind with no row is drawn on the CHICKEN's sheet, only so an unknown kind
  // cannot ask Phaser for a null texture (creature_wheel.test.js pins that every
  // kind drawn here has a row).
  const creatureSheet = (kind) => (SL && SL.creatureSheet ? SL.creatureSheet(kind) : kind) || 'chicken';
  const creatureTint = (SL && SL.creatureTint) || (() => 0xffffff);
  const creatureAlpha = (SL && SL.creatureAlpha) || (() => 1);
  const creatureGlow = (SL && SL.creatureGlow) || (() => null);
  // HOW the sheet moves — the same table, for the same reason as the tint
  // above. `anim` names a Phaser animation, which owns the cycle; `frameMs`
  // steps the row-0 cycle here instead; a kind with neither is drawn at rest
  // on frame 0. `hop` is the continuous bounce a slime and every cave monster
  // wear, and `airborne` is a flier's smaller, fainter contact shadow.
  const creatureAnim = (SL && SL.creatureAnim) || (() => null);
  const creatureAppearance = (SL && SL.creatureAppearance) || ((c) => ({ frame: 0, flipX: !!c._faceFlip }));
  const creatureHop = (SL && SL.creatureHop) || (() => null);
  const creatureAirborne = (SL && SL.creatureAirborne) || (() => false);
  // A giant's sheet, frame count and shadow are its base kind's.
  const baseKind = (SL && SL.baseKind) || ((kind) => kind);
  const giantMul = (kind) => SL ? SL.creatureScale(kind) / SL.creatureScale(baseKind(kind)) : 1;
  // The ground line a creature stands on, relative to its cell centre. Shared
  // with the shadow pass below so the sprite and its shadow can never drift:
  // with the origin above, placing the sprite at sy + this lands the art's
  // bottom edge exactly on the shadow's centre.
  const CREATURE_GROUND_DY = (typeof SpriteLayout !== 'undefined'
    && SpriteLayout.CREATURE_GROUND_DY != null) ? SpriteLayout.CREATURE_GROUND_DY : 2;

  // Pool effects with the visible creatures and seat them beside their body
  // in the same depth-sorted container. Hidden/offscreen actors leave no trail.
  scene._creatureMeleePool ||= [];
  let meleeUsed = 0;
  for (const effect of scene._creatureMeleePool) effect.setVisible(false).clear();
  Render.renderPool(scene, scene.creaturePool, scene.creaturesContainer, creatureList, (s, item) => {
    const { c, dx, dy } = item;
    const { x: sx, y: sy } = project(dx, dy);
    setWorldDepth(s, item._z ?? 0);    // screen-row z-order (see the z-order pass)
    if (Render.drawCreatureDisguise(s, c, sx, sy, performance.now())) return;
    // ONE BRANCH FOR EVERY CREATURE: the sheet, frame stepping and float all come
    // from the creature table (SpriteLayout: creatureSheet / anim / frameMs /
    // frames / hop / float / foot / scale), so two kinds sharing a sheet cannot
    // drift apart.
    const actor = typeof HeadingUp !== 'undefined' ? HeadingUp.appearanceActor(scene, c) : c;
    const npcArt = c.kind === 'npc' ? SL.npcAppearance(actor, performance.now()) : null;
    const appearance = npcArt ? null : creatureAppearance(actor, performance.now());
    const visualKind = SL.creatureVisualKind(c);
    const pet = Combat.isTame(c) && !npcArt;
    const down = pet && typeof Pets !== 'undefined' && Pets.isDown(c, Date.now());
    const vivid = !pet && !npcArt && Combat.isElite(c);
    const baseSheet = npcArt ? npcArt.sheet : creatureSheet(visualKind);
    const pendingSheet = !scene.textures.exists(baseSheet);
    const texKey = pendingSheet ? 'creature_loading' : pet ? Render.petTexture(scene, c.kind, baseSheet, c.tint)
      : vivid ? Render.vividTexture(scene, c.kind, baseSheet) : baseSheet;
    const anim = creatureAnim(visualKind);
    // A baked sheet (a pet's neutral one, an elite's vivid one) is not the
    // sheet Phaser's anims name, so its frame is stepped here.
    // Keep an actor visible on a cold transition while its sheet is in flight.
    // Never bake a missing texture into a permanent pet/elite palette.
    if (pendingSheet) {
      s.anims?.stop();
      setTextureIfDifferent(s, texKey, 0);
      s.setFrame(0);
    } else if (pet || (vivid && texKey !== baseSheet)) {
      s.anims?.stop();
      const frame = down ? 0 : Render.petFrame(scene, anim, appearance.frame, performance.now());
      if (s.texture.key !== texKey) s.setTexture(texKey, frame); else s.setFrame(frame);
    } else if (npcArt) {
      s.anims?.stop();
      if (s.texture.key !== texKey) s.setTexture(texKey, npcArt.frame);
      else s.setFrame(npcArt.frame);
    } else if (anim) {
      // An animated kind: Phaser owns the cycle (the anims are defined in
      // app.js create()), so the frame is never set here.
      if (setTextureIfDifferent(s, texKey)) s.play(anim);
    } else {
      if (s.texture.key !== texKey) { s.anims?.stop(); s.setTexture(texKey, 0); }
      // Shared with the preview: directional cycles or the existing sheet hop.
      s.setFrame(appearance.frame);
    }
    // How far off the ground the body is drawn: its constant float (a crow
    // perches high, a bat hovers) plus, for a hopping kind, the live bounce.
    let lift = down ? 0 : Math.max(creatureFloat(c.kind),
      Conditions.flying(c) ? CONSUMABLE_SPEC.flight_potion.liftPx : 0);
    const hop = creatureHop(c.kind);
    if (hop && !down) {
      // Phase-offset per creature off a cached hash of its id, so a pack of
      // slimes doesn't pulse in unison.
      if (c._hopSeed == null) c._hopSeed = strHash31(c.id || '');
      // The bounce is the ART ROW's (SpriteLayout.creatureHop — only a kind
      // whose sheet has no hop of its own; the slimes draw theirs, above).
      // `fly` is a movement trait (app.js step length / stalk jitter); the
      // LOOK is the art row's.
      const ph = ((performance.now() + c._hopSeed) % hop.ms) / hop.ms;
      lift += Math.round(Math.abs(Math.sin(ph * Math.PI)) * hop.px);
    }
    // A softened lair guard is drawn smaller (creatureInstScale).
    s.setOrigin(0.5, creatureFoot(visualKind)).setScale(creatureScale(visualKind, creatureInstScale(c)))
     .setPosition(Math.round(sx), Math.round(sy) + CREATURE_GROUND_DY - lift);
    if (pendingSheet) s.setOrigin(0.5, 1).setDisplaySize(24, 24);
    s._huAnchor = { x: Math.round(sx), y: Math.round(sy) + CREATURE_GROUND_DY };
    Render.applyEmergence(s, c, performance.now());
    // A resting NPC lies down; every other body stands at the pool's reset.
    if (npcArt && NPC.isDormant(c)) s.setRotation(Math.PI / 2).setOrigin(0.5, 0.5);
    Render.petDownPose(s, down);
    if (!npcArt) s.setFlipX(appearance.flipX);
    // Rare shiny animals wear the warm sheen; an ELITE monster (the same
    // flag) keeps its own colours, made vivid (Render.vividTexture), so you
    // still see what it is. Pooled sprites keep their last tint, so set an explicit colour
    // every frame (white for the common, plain case). A foe the Frost Powder
    // chilled (Combat.isChilled — the `frozen` status row, a SLOW) wears ice
    // over either. The plain case is the KIND'S OWN tint, not a blanket
    // white: a cave slime is the surface slime's sheet and its tint is the
    // only thing that says so (SpriteLayout.CAVE_SLIME_TINT). Chilled and
    // other status tints still win over it. Shiny rarity uses the rim and
    // sweep without recolouring the body.
    const chilled = Combat.isChilled(c, Date.now());
    // ON FIRE (Combat.burning): the `burning` row's tint, FLICKERED against
    // the body's own colour so it reads as flame, not a sheen. Ice still
    // wins — a chilled body shows the ice.
    const afire = !chilled && Combat.burning(c) && Conditions.conditionTintOn('burning', performance.now());
    // POISONED (Combat.poisoned): the `poison` row's steady tint, under the
    // ice and the flame — the same colour the player's body holds.
    const poisoned = !chilled && !afire && Combat.poisoned(c, performance.now());
    // A STATUS JUST LANDED (Combat.flagStatus — a sleep, a charm, the frost,
    // a fear, the madness, a fresh burn, a thrown potion's buff): the body
    // flicks the status's own colour for STATUS_FLASH_MS, over everything
    // (it is the instant, not the state), and its word pops once over the
    // head through the damage-number lane (app.js _popCreatureText). The
    // pop is drawn HERE, by whoever first draws the creature, because only a
    // drawn creature has a screen point; a word older than the flick (the
    // foe was off screen when it landed) is dropped rather than popped late.
    const flick = Combat.statusFlashTint(c, performance.now());
    if (c._statusPop) {
      const pop = c._statusPop;
      c._statusPop = null;
      if (flick != null && scene._popCreatureText) scene._popCreatureText(c, pop.label, pop.color);
    }
    s.setTint(flick != null ? flick : chilled ? FROZEN_TINT : afire ? Conditions.DEFINITIONS.burning.tint : poisoned ? Conditions.DEFINITIONS.poison.tint : pet && Number.isFinite(c.tint) ? c.tint : npcArt ? npcArt.tint : creatureTint(c.kind));
    if (c._supportUntil > performance.now() && !chilled) s.setTintFill(0x8cefa0);
    Render.setShine(s, !!c.shiny && !chilled, c.id, !vivid);
    // The row's opacity (the ghost's see-through body), every frame — a pooled
    // sprite keeps whatever alpha its last creature wore.
    s.setAlpha(creatureAlpha(c.kind));
    // Where the body's centre landed — the glow pass below sits on it, so the
    // halo rides the hover and the bob with the sprite.
    item._bodyY = s.y - (s.originY - 0.5) * s.displayHeight;
    item._groundAnchor = s._huAnchor;
    if (c._meleeSwing && !down) {
      const pose = Render.meleePose(c._meleeSwing, performance.now(), 'sword',
        c._meleeSwing.reachCells * CELL_PX);
      if (pose) {
        let effect = scene._creatureMeleePool[meleeUsed];
        if (!effect) {
          effect = scene.add.graphics();
          scene.creaturesContainer.add(effect);
          scene._creatureMeleePool.push(effect);
          worldDepthDirty = true;
        }
        meleeUsed++;
        effect._poolIdleSince = null;
        effect.setActive(true).setVisible(true);
        setWorldDepth(effect, (item._z ?? 0) + 0.1);
        Render.drawMelee(effect, pose, s.x, item._bodyY, Render.enemyMeleeColor(c));
      } else delete c._meleeSwing;
    }
  });

  retireSpritePoolFrom(scene._creatureMeleePool, meleeUsed);

  // THE GHOST'S GLOW — a non-lighting halo on each glowing kind, on its body
  // centre, in the layer ABOVE the lightmap (app.js ghostGlowContainer), so it
  // reads in the dark without lighting anything. See SpriteLayout.GHOST_GLOW.
  if (scene.ghostGlowPool && scene.ghostGlowContainer) {
    const glowList = creatureList.filter((it) => creatureGlow(it.c.kind));
    Render.renderPool(scene, scene.ghostGlowPool, scene.ghostGlowContainer, glowList, (s, item) => {
      const glow = creatureGlow(item.c.kind);
      const { x: sx } = project(item.dx, item.dy);
      setTextureIfDifferent(s, 'ghost_glow');
      s.setOrigin(0.5, 0.5).setDisplaySize(glow.px * creatureInstScale(item.c), glow.px * creatureInstScale(item.c))
       .setPosition(Math.round(sx), Math.round(item._bodyY))
       .setAlpha(glow.alpha);
      // The body's own ground anchor: heading-up turns the hovering body
      // upright about its feet, and the halo must turn with it or it is
      // left floating beside the ghost whenever the map is rotated.
      s._huAnchor = item._groundAnchor;
    });
  }


  // Plants and creatures use the same ground discs and gameplay radii.
  if (scene.auraContainer) {
    scene.enemyAuraPool ||= [];
    const auraList = [];
    for (const item of creatureList) {
      const aura = (typeof PotionEffects !== 'undefined' && PotionEffects.active(item.c, 'blight_potion'))
        ? CONSUMABLE_SPEC.blight_potion
        : (typeof EnemyRoster !== 'undefined' ? EnemyRoster.get(item.c.kind)?.aura : null);
      if (aura) auraList.push({ ...item, aura });
    }
    Render.renderAuras(scene, scene.enemyAuraPool, auraList, project);
    scene.plantAuraPool ||= [];
    const plantAuras = [];
    for (const item of plantedList) {
      const aura = Crops.effectFor(item.p)?.aura;
      if (aura) plantAuras.push({ ...item, aura });
    }
    Render.renderAuras(scene, scene.plantAuraPool, plantAuras, project);
    scene.playerAuraPool ||= [];
    const playerAuras = [];
    if (Buffs.until('frostAura', scene.save, scene) > Date.now()) {
      const player = playerWorldM(scene);
      playerAuras.push({ dx: player.x - pWorldX, dy: player.y - pWorldY,
        aura: CONSUMABLE_SPEC.tome_frost_aura.aura });
    }
    // The Comet Ring's fire (scene_consumables.js _tickCometAura —
    // scene._cometAura): the disc is exactly as wide as the aura burns this
    // frame, and brighter the more it is stoked.
    const comet = scene._cometAura;
    if (comet?.lit && comet.radiusCells > 0) {
      const player = playerWorldM(scene);
      playerAuras.push({ dx: player.x - pWorldX, dy: player.y - pWorldY,
        aura: { texture: UNIQUE_JEWELRY.comet_ring.cometAura.texture, radiusCells: comet.radiusCells,
          alpha: 0.55 + 0.4 * comet.intensity } });
    }
    Render.renderAuras(scene, scene.playerAuraPool, playerAuras, project);
  }

  scene._pressureTrapPool ||= [];
  Render.renderPool(scene, scene._pressureTrapPool, scene.creaturesContainer, pressureList, (s, it) => {
    const { x: sx, y: sy } = project(it.dx, it.dy);
    const key = it.plate ? 'cave_mechanisms' : it.h.kind === 'gas' ? 'pressure_gas_grate'
      : it.h.kind === 'ball' ? 'rolling_ball' : 'sliding_spike_wall';
    s.anims?.stop();
    const frame = it.plate ? ((fnv1aFrom(0x706c6174, it.h.id) >>> 0) % 2 ? 16 : 2) + (it.h.pressed ? 1 : 0)
      : it.h.kind === 'gas' ? 0 : it.h.frame;
    s.setTexture(key, frame).setOrigin(.5, .5).setDisplaySize(CELL_PX, CELL_PX)
      .setPosition(Math.round(sx), Math.round(sy))
      .setAlpha(it.plate && it.h.effect !== 'ghost' ? PressureTraps.CONFIG.plateAlpha : 1)
      .setTint(it.plate && it.h.pressed ? 0x999999 : 0xffffff);
    setWorldDepth(s, it._z);
  });

  scene._environmentHazardPool ||= [];
  Render.renderPool(scene, scene._environmentHazardPool, scene.creaturesContainer, environmentList, (s, it) => {
    const h = it.h, { x: sx, y: sy } = chasmAt.get(h) || project(it.dx, it.dy);
    const cfg = EnvironmentHazards.CONFIG[h.type];
    s.anims?.stop();
    s.setTexture(h.phase === 'open' && cfg.openTexture || cfg.texture, connectedArt.get(h)?._chasmMask ?? h.frame)
      .setOrigin(...cfg.renderAnchor).setDisplaySize(cfg.widthCells * CELL_PX, cfg.heightCells * CELL_PX)
      .setPosition(Math.round(sx), Math.round(sy)).setAlpha(1).setTint(0xffffff);
    setWorldDepth(s, it._z);
  });

  // Whirlwinds share ground-anchor depth ordering with actors and trees.
  scene._whirlwindPool ||= [];
  Render.renderPool(scene, scene._whirlwindPool, scene.creaturesContainer, whirlwindList, (s, it) => {
    const { x: sx, y: sy } = project(it.dx, it.dy);
    s.anims?.stop();
    const { frameSize, anchor } = Whirlwinds.CONFIG;
    s.setTexture('whirlwind', it.h.frame).setOrigin(anchor[0] / frameSize, anchor[1] / frameSize)
      .setDisplaySize(frameSize, frameSize).setPosition(Math.round(sx), Math.round(sy))
      .setAlpha(1).setTint(0xffffff);
    setWorldDepth(s, it._z);
  });

  // Contact shadows under creatures. Unlike the sprite, the shadow stays
  // pinned to the CELL — it never rides the hop/hover offset — so a bouncing
  // slime or a hovering bat reads as leaving the ground instead of sliding
  // along it. Width is per-kind rather than measured, because creature sheets
  // animate (a measured shadow would pulse frame to frame).
  if (scene.creatureShadowPool && scene.shadowContainer) {
    Render.renderPool(scene, scene.creatureShadowPool, scene.shadowContainer, creatureList, (s, item) => {
      const { c, dx, dy } = item;
      const { x: sx, y: sy } = project(dx, dy);
      const w = (CRITTER_SHADOW_W[baseKind(c.kind)] || 18) * giantMul(c.kind) * creatureInstScale(c);
      seatShadow(s, creatureAirborne(c.kind) ? 'airborne' : 'creature', w, Math.round(sx), Math.round(sy) + CREATURE_GROUND_DY);
    });
  }

  // THE ELITE'S RUNE CIRCLE: two baked bands of runes flat on the ground
  // under its feet (the cell, never the hop), turning against each other and
  // pulsing gently, under every renderer. Baked white and tinted the rank's
  // colour (Combat.ELITE_RANKS ring). The bakes are rotation strips
  // (GROUND_MARK): the spin and the compass turn are both strip frames, and
  // the sprite itself is never rotated — heading-up counter-rotates it like
  // the contact shadows beside it, so the ellipse stays flat on the ground.
  Render.announceElites(scene, creatureList, project);
  if (scene.shadowContainer) {
    scene.eliteRingPool ||= [];
    const elites = creatureList.filter(({ c }) => Combat.isElite(c) && !Combat.isConcealed(c));
    const pulseNow = performance.now();
    const bands = elites.flatMap(item => ['outer', 'inner'].map(band => ({ ...item, band })));
    Render.renderPool(scene, scene.eliteRingPool, scene.shadowContainer, bands, (s, item) => {
      const { x: sx, y: sy } = project(item.dx, item.dy);
      const size = ELITE_RING_PX * giantMul(item.c.kind) * creatureInstScale(item.c);
      const key = item.band === 'outer' ? 'elite_ring' : 'elite_ring_inner';
      const ring = Combat.eliteRank(item.c).ring;
      s.setTexture(Render.canvasTint(scene, key, ring),
        Render.groundMarkFrame(scene, key, (pulseNow / 1000) * ELITE_RING_SPIN[item.band]));
      // The baked circle is drawn top-down; GROUND_MARK.tilt lays it flat on
      // the ground in the map's tilted view.
      s.setOrigin(0.5, 0.5).setDisplaySize(size, size * GROUND_MARK.tilt)
       .setPosition(Math.round(sx), Math.round(sy) + CREATURE_GROUND_DY + SHADOW_LOOK.creature.dy)
       .setTint(ring)
       .setAlpha(0.8 + 0.2 * Math.sin(pulseNow / 450 + (strHash31(item.c.id || '') % 7)));
    });
    Render.setEliteWarp(scene, elites.filter(({ c }) => Combat.eliteRank(c).warp).map(({ dx, dy, c }) => {
      const { x, y } = project(dx, dy);
      return { x, y: y + CREATURE_GROUND_DY - 6 * creatureInstScale(c), scale: giantMul(c.kind) * creatureInstScale(c) };
    }));
  }

  // Shiny light sources work on every renderer. When pre-FX is unavailable,
  // a gold sparkle supplies the rarity cue instead of the rim and sweep.
  // Both paths preserve the sprite's own colours.
  const sparkList = [];
  const pushSpark = (it, id) => sparkList.push({ dx: it.dx, dy: it.dy, id: id || '' });
  for (const it of creatureList) if (it.c.shiny) pushSpark(it, it.c.id);
  for (const it of plantedList) {
    if (it.p.wildId && isShiny(it.p.wildId, SHINY_RATE.flora)) pushSpark(it, it.p.wildId);
  }
  // Iterate filteredObj, NOT objList: a chopped shiny tree stays in objList (it
  // depth-sorts / tracks state) but renders no sprite, and would leave a sparkle
  // over the empty cell.
  sparkList.push(...Render.buildingShineItems(scene, filteredObj));
  const _sparkNow = Date.now();
  for (const it of filteredObj) {
    if (isTreeLike(it.o.kind) && isShiny(it.o.id, SHINY_RATE.tree)) {
      pushSpark(it, it.o.id);
    }
    // The GLINT ROCK (interactables.js isGlintRock — the one predicate the
    // drop reads too): no light, no sheen, no star hovering all day — a
    // small glint on the stone for GLINT_ROCK_SHOW_MS, once every 10-60 s
    // (glintRockPhase), drawn under WebGL and Canvas alike. `glint` carries
    // the glint's 0..1 progress; the draw below fades it in and out on it.
    // filteredObj, like the trees: a broken rock is spent and glints no more.
    if (it.o.kind === 'mineralrock' && isGlintRock(it.o)) {
      const k = glintRockPhase(it.o.id, _sparkNow, scene._orbReveal?.get(it.o.id));
      if (k >= 0) sparkList.push({ dx: it.dx, dy: it.dy, id: it.o.id, glint: k });
    }
    const chestPhase = orbChestRevealPhase(it.o, scene._orbReveal, _sparkNow, spentIds);
    if (chestPhase >= 0) sparkList.push({ dx: it.dx, dy: it.dy, id: it.o.id, glint: chestPhase, orbChest: true });
  }
  // Shiny fish glint on their water cell until landed (items.js
  // shinyFishSpots — a per-tile derived list, so no grid scan per frame; its
  // first derivation is spread over frames, SHINY_FISH_SCAN_MS a frame).
  // The surface, and a floor with a catch pool of its own (the sewer's
  // channels): a plain cave's water is not the surface's fishing spots.
  if (((scene.depth || 0) === 0 || WorldGen.floorProfile(scene.depth).fishPool) && typeof shinyFishSpots === 'function') {
    const fished = scene.fishedSpotSet;
    const fishUntil = performance.now() + SHINY_FISH_SCAN_MS;
    const tpc = scene.playerToWorldCell();
    forEachLoadedTile(tpc.tx, tpc.ty, (entry, tx, ty) => {
      for (const f of shinyFishSpots(entry, tx, ty, fishUntil)) {
        if (fished && fished.has(f.id)) continue;
        // The spot's centre in this save's metre frame, kept on the spot
        // (the per-tile list is derived once; the frame is fixed by
        // create(), whose startWorldM object keys it) — every spot in the
        // ring was re-projected per step.
        if (f._mFrame !== scene.startWorldM) { f._m = tileCellCenterMeters(scene, tx, ty, f.ix, f.iy); f._mFrame = scene.startWorldM; }
        const m = f._m;
        const dx = m.x - pWorldX, dy = m.y - pWorldY;
        // View box first: a cover ray per off-screen spot of the ring cost
        // most of a walking frame (rays are re-traced whenever the body moves).
        if (inViewBox(dx, dy, halfM) && !Render.coverHidden(scene, m, true)) sparkList.push({ dx, dy, id: f.id });
      }
    });
  }
  // A glint rock throws no light: its cue is the glint alone.
  if (LIGHTS) for (const it of sparkList) if (it.glint == null) LIGHTS.offerShiny(scene, it.id, it.dx, it.dy, halfM);
  // Buildings never draw the star: their material shines instead
  // (Render.SHINY_BUILDING), on top of the shared warm shiny light.
  const canShine = Render.canShine(scene);
  const sparkDrawn = sparkList.filter(it => !it.building && (!canShine || it.glint != null));
  Render.renderPool(scene, scene.sparkPool, scene.sparkContainer, sparkDrawn, (s, item) => {
    setTextureIfDifferent(s, 'shiny_spark');
    const { x: sx, y: sy } = project(item.dx, item.dy);
    if (item.glint != null) {
      // The rock's glint: a small star on the stone's upper face that swells
      // and fades over its GLINT_ROCK_SHOW_MS (sin envelope, 0→1→0) with a
      // quarter turn — a catch of light, not the shinies' twinkle. About a
      // third the star's size at its peak (~10px from the 32px texture).
      const e = Math.sin(item.glint * Math.PI);
      s.setOrigin(0.5, 0.5)
       .setScale(item.orbChest ? 0.45 + 0.08 * Math.sin(item.glint * Math.PI * 6) : 0.18 + 0.14 * e)
       .setAlpha(item.orbChest ? 0.9 * Math.min(1, (1 - item.glint) * 6) : 0.9 * e)
       .setAngle(item.glint * (item.orbChest ? 360 : 90))
       .setPosition(Math.round(sx + (item.orbChest ? 0 : 3)), Math.round(sy - (item.orbChest ? 8 : 4)));
      return;
    }
    // Desync each marker's twinkle off a stable per-id phase so a cluster of
    // shinies shimmers out of step rather than blinking in unison.
    const phase = ((_sparkNow + (strHash31(item.id) % 2600)) % 2600) / 2600;   // 0..1
    const wave = 0.5 + 0.5 * Math.sin(phase * Math.PI * 2);        // 0..1
    const bob = Math.round(2 * Math.sin(phase * Math.PI * 2));     // -2..2 px
    const scl = 0.5 + 0.30 * wave;                                 // ~16..~26px from 32px tex
    // Pin the sparkle's TOP to the cell's top edge (origin is centred, so add
    // half the scaled height) so it sits AT THE TOP of, but INSIDE, the cell —
    // growing downward as it twinkles instead of floating above the cell.
    const halfH = 16 * scl;                                        // half the scaled 32px texture
    const yTop = sy - CELL_PX / 2 + 1;                             // cell top, 1px inset
    s.setOrigin(0.5, 0.5)
     .setScale(scl)
     .setAlpha(0.55 + 0.45 * wave)
     .setAngle(phase * 360)                                        // slow shimmer spin
     .setPosition(Math.round(sx), Math.round(yTop + halfH + bob));
  });

  // Apply screen-row order only when an assigned depth or the pool membership
  // changed. Phaser renders a container's children in list order, but sorting
  // hundreds of pooled (including hidden) children on every camera pixel adds
  // no information while the ground order stands.
  const worldChildCountAfter = worldList?.length ?? 0;
  if (worldChildCountAfter !== worldChildCountBefore || scene._worldDepthMembershipDirty) worldDepthDirty = true;
  if (worldDepthDirty && scene.worldContainer?.sort) {
    scene.worldContainer.sort('depth');
    scene._worldDepthSorted = true;
  }
  scene._worldDepthChildCount = worldChildCountAfter;
  window.__boot?.count?.('world depth sorted', worldDepthDirty ? 1 : 0);

  // ── The lightmap ──────────────────────────────────────────────────────────
  // Last, once every light is known: the campfires on this depth, the
  // buildings the scan offered above, and the player. Anchored like every
  // sprite in this pass (metres from the camera anchor), so the lights slide
  // with a peek and stay on the ground they belong to.
  Render.drawVariantLabels(scene, pWorldX, pWorldY, halfM);
  if (LIGHTS) LIGHTS.draw(scene, pWorldX, pWorldY, halfM);
};

// Shared appearance rules for the live renderer and static review canvases.
// Callbacks that change gameplay appearance remain opt-in through spec.after.
// A plant's contact shadow: the prop rule (0.9 × the trimmed art width,
// SHADOW_LOOK.prop's aspect) centred on the seated art's foot, at the plant
// alpha, so the ellipse tucks behind the plant like every other standing prop
// and turns about the same cell point. `dyPx` is that foot, which also orders
// the plant among props by depth. Same numbers in-game and in review, where
// `plant` may be null for a bare look carrying its `frame`.
Render.wildplantShadow = function (plant, art = wildplantSprite(plant)) {
  if (!art?.shadow) return null;
  const asset = ASSETS[art.sheet];
  if (!asset) return null;
  const frame = plant ? wildplantFrame(plant) : (art.frame ?? art.frames?.[0] ?? 0);
  const place = Render.plantPlacement(plant, art, frame, MAX_GROWTH_STAGE);
  const bb = SpriteLayout.ART_BOUNDS[`${art.sheet}:${frame}`];
  const width = Math.max(8, (bb ? bb.maxX - bb.minX : asset.frameWidth) * place.scl * 0.9);
  return { width, height: width * SHADOW_LOOK.prop.aspect,
    dyPx: place.dyPx + ((bb ? bb.maxY : asset.frameHeight) - place.oy * asset.frameHeight) * place.scl,
    alpha: SHADOW_LOOK.plant.alpha };
};
// Where the planted pass draws a plant frame, read by the shadow above too so
// the two can never drift: the drawn scale (the look's, times the planted
// crop's 0.8 shrink or a procedural background's `_terrainScale`), the
// origin row, and the seat offsets.
// Opaque art uses the same drawn-contact rubric as object props. Flat pickups
// retain centred ground placement. Crops keep their existing stage origin and
// planted size/lift; planter overlays follow their furniture's seating offset.
Render.plantPlacement = function (plant, art, frame, stage, scene) {
  if (plant?.planter) {
    const seat = RENDER_SPEC.furniture.planterCrop;
    const planter = scene?.save?.furniture?.find(o => o.id === plant.planter);
    const bounds = planter && SpriteLayout.ART_BOUNDS[`furniture:${furnitureFrame(planter)}`];
    let lift = 0, shiftX = 0;
    if (bounds) {
      const normal = SpriteLayout.seatInCell(bounds, 0.5, 0.5, FURNITURE_SCALE, FURNITURE_SCALE);
      const flipped = furnitureSpec(planter)?.flip && planter.flip;
      const base = flipped ? { ...bounds, baseX: bounds.fw - bounds.baseX,
        minX: bounds.fw - bounds.maxX, maxX: bounds.fw - bounds.minX } : bounds;
      const placed = SpriteLayout.contactSeat(base, 0.5, 0.5, FURNITURE_SCALE, FURNITURE_SCALE, true);
      lift = placed.dyPx - normal.dyPx;
      const centred = SpriteLayout.seatInCell(base, 0.5, 0.5, FURNITURE_SCALE, FURNITURE_SCALE);
      shiftX = placed.dxPx - centred.dxPx;
    }
    return { scl: seat.scale, oy: seat.originY, dxPx: shiftX, dyPx: seat.dyPx() + lift };
  }
  const isCropsSheet = !art || (!art.custom && art.sheet !== 'springcrops');
  const oy = (stage === 0 && isCropsSheet) ? 0.85 : 0.5;
  const isPlantedCrop = !!plant && plant.wildId == null && !plant._placedRock;
  const scl = ((art && art.scale != null) ? art.scale : 2) * (isPlantedCrop ? 0.8 : (plant?._terrainScale ?? 1));
  const bounds = art && SpriteLayout.ART_BOUNDS[`${art.sheet}:${frame}`];
  const asset = art && typeof ASSETS !== 'undefined' ? ASSETS[art.sheet] : null;
  const box = bounds || (asset?.frameWidth && asset?.frameHeight
    ? { fw: asset.frameWidth, fh: asset.frameHeight, minX: 0, minY: 0,
      maxX: asset.frameWidth, maxY: asset.frameHeight } : null);
  const layer = WorldLayers.forObject({ ...plant, kind: 'wildplant' });
  const seat = box ? layer === WorldLayers.GROUND_DECAL
    ? SpriteLayout.seatInCell(box, 0.5, oy, scl, scl)
    : SpriteLayout.contactSeat(box, 0.5, oy, scl, scl, layer === WorldLayers.STEP_OVER_PROP)
    : { dxPx: 0, dyPx: 0 };
  return { scl, oy, dxPx: seat.dxPx, dyPx: seat.dyPx - (isPlantedCrop ? 3 : 0) };
};

// What varies per DRAW PASS for the spec below: the scene, the frame's
// house-role cache (Houses.displayRole, resolved once per visible house by
// drawObjects) and the ripe fruit the fruittree rows hang on their trees.
// Each resolver owns its context; callbacks receive it explicitly. The
// shared spec table is built once, including its callbacks.
const { RENDER_SPEC, resolveAppearance, _houseRole, _houseKey, _houseScale, _houseBaseScale, _houseArtH, _houseFootPx, _houseArtMidPx } = (() => {
  // Per-kind render spec — `key` is the texture key (or fn(o) for variants),
  // `frame` (optional) picks a specific frame (literal | fn(o)), `origin`/`scale`
  // are passed straight to Phaser. Lookup-on-miss returns null and the sprite
  // hides — used for variants that haven't baked yet.
  // Supply-crate / lowtier-chest sprite scale (the 16×16 `box` art).
  // Supply crates fill about 14px of the 32px cell.
  const CRATE_SCALE = 0.8 * 1.1;
  // Selected native16 barrel crops preserve the previous24 frame's display size.
  const SMALL_POI_SCALE = 1.3;
  // Keep barrel and pot tuning independent so the two silhouettes balance.
  const BARREL_SCALE = 1.1 * 1.1;
  // Clay pots (and their smashed frame, the same look) drew at 4/3 and read a
  // fifth too large beside the barrels; 20% off that, per the Oct 2026 pass.
  const CLAY_POT_SCALE = (4 / 3) * 0.8 * 0.9 * 0.92 * 0.85;
  // The broken WAGON an old-trade-road bus stop wears (loot.js chestLook): the
  // compact 32×32 frame fits within a 2×2-cell footprint at the usual prop
  // scale. Its one blank bottom row seats the wheels above the anchor edge.
  const WAGON_SCALE = 1.28;
  // (A function: CELL_PX is app.js's, which loads after this table is built.)
  const WAGON_DY_PX = () => CELL_PX * 0.5 - 1 + WAGON_SCALE;
  // Render-spec callbacks receive the world object, while the object walk
  // carries the role on its frame item. This map bridges those APIs without
  // resolving the role again; Houses.displayRole owns the verdict.
  const _houseRole = (o, scene, pass) => pass.houseRoles.get(o);
  // ── Tree size + fruit-tree growth helpers (shared by the specs below) ──
  // Timber tree frames/scales are shared with previews through util.js.
  // Fruit-tree life-cycle frames, in 32px-wide frame indices (sheets are sliced
  // 32×48 — see assets.js; each tree is a full 32px column, NOT 16). The Apple
  // and Peach sheets DON'T share a layout, so map each explicitly:
  //   apple (15 frames): 0 sprout, 2 young, 4 mature-green, 8 mature blossom.
  //   peach (13 frames): 0 sprout, 2 young, 3 mature-green, 4 blossom.
  // (Other frames include seasonal / stump / white-matte cells.)
  //
  // A BEARING tree keeps the mature frame and wears its fruit as a separate
  // sprite on the canopy (the fruit pass at the end of this function), so the
  // sheets' own fruiting cells (apple 7, peach 5) are not drawn. `grow` ends on
  // the mature frame it already passed at stage 2: stage 3 is blossom, stage 4
  // is the same mature tree with fruit hung on it.
  const FRUIT_FRAMES = {
    apple: { grow: [0, 2, 4, 8, 4], mature: 4, blossom: 8 },
    worldpeach: { grow: [0, 2, 3, 4, 3], mature: 3, blossom: 4 },
  };
  const _ftSpec = (o) => FRUIT_FRAMES[o.species === 'worldpeach' ? 'worldpeach' : 'apple'];
  const _ftState = (o, scene, pass) => Crops.fruitTreeState(o, scene.save.fruitPicked?.[o.id], pass.fruitNow);
  const _ftStage = (o, scene, pass) => _ftState(o, scene, pass).stage;
  const _ftBearing = (o, scene, pass) => _ftState(o, scene, pass).ready;
  // Gentle hue nudge: lighten the sampled crown colour halfway to white so the
  // multiplicative tint shifts the sprite's hue without darkening it to mud.
  const _crownTint = (hex) => {
    const n = parseHex(hex);
    return n == null ? 0xffffff : mixHex(n, 0xffffff, 0.5);
  };

  // Texture key + frame for a house, by role. Named (rather than inlined in
  // RENDER_SPEC) because the scale fit and the shadow pass both need to look
  // up the same art the sprite will actually draw.
  const _houseKey = (o, scene, pass) => Render.houseTextureKey(_houseRole(o, scene, pass), o, scene);
  const _houseFrame = (o, scene, pass) => Render.houseTextureFrame(_houseRole(o, scene, pass), o, scene);
    // Every building is sized by ONE rule (BUILDING_ART / houseArtScale in
    // util.js): draw at your own footprint, clamped to a range stated in DRAWN
    // CELLS. render.js reads the art's real frame width (which turns a cell count
    // into a sprite scale) and hands it over with the role (fort, trailer, or the
    // shared house row). Unmeasurable frames come back as 0, which the rule answers
    // with 1; the sprite is already hidden then.
  const _houseFrameW = (o, scene, pass) => {
    const T = scene.textures;
    if (!T || !T.exists(_houseKey(o, scene, pass))) return 0;
    const fr = T.get(_houseKey(o, scene, pass)).get(_houseFrame(o, scene, pass));
    return (fr && fr.width) || 0;
  };
  const _houseBaseScale = (o, scene, pass) =>
    buildingBaseScale(_houseFrameW(o, scene, pass), _houseRole(o, scene, pass), CELL_PX);
  // The house art's drawn height, game px (0 before its texture loads).
  const _houseArtH = (o, scene, pass) => {
    if (Render.proceduralHouse(o, scene)) return scene._proceduralBuildings.get(o.id).height;
    const T = scene.textures;
    if (!T || !T.exists(_houseKey(o, scene, pass))) return 0;
    const fr = T.get(_houseKey(o, scene, pass)).get(_houseFrame(o, scene, pass));
    return ((fr && fr.height) || 0) * _houseScale(o, scene, pass);
  };
  // A live hive draws at its own row's `artScale` over the footprint fit
  // (Hives.KINDS), so its seat, label and tap bounds all follow the art.
  const _houseScale = (o, scene, pass) =>
    houseArtScale(o.area, _houseFrameW(o, scene, pass), _houseRole(o, scene, pass), scene.cellM, CELL_PX)
      * (Render.hiveSpec(o, scene)?.artScale || 1);
  // Where a house's art stands, game px from its anchor cell's centre: the
  // centre of mass of its footprint (worldgen footprintFootOffset, in cells).
  // A house with no recorded footprint stands on its anchor cell's centre.
  const _houseFootPx = (o) => ({ x: Math.round((o.footDx || 0) * CELL_PX), y: Math.round((o.footDy || 0) * CELL_PX) });
  // The middle of the drawn art, same frame: roof plates and bubbles hang off it.
  const _houseArtMidPx = (o, scene, pass) => {
    const foot = _houseFootPx(o);
    return { x: foot.x, y: foot.y - _houseArtH(o, scene, pass) / 2 };
  };

  const RENDER_SPEC = {
    // A felled tree leaves the stump cut from its own sheet's trunk
    // (tree_stumps.png, one 32×48 frame per TREE_STUMP_FRAME look) at the
    // tree's species scale, so its width, colour and crown tint match the
    // trunk that stood there. Street scenery stumps keep the decor art.
    tree_stump: { key: o => o._stumpOf ? 'tree_stumps' : 'street_decor_stump',
                  frame: o => o._stumpOf ? TREE_STUMP_FRAME[o._stumpOf] : '__BASE',
                  origin: [0.5, 0.5],
                  scale: o => o._stumpOf ? TREE_ART_SCALE[o._stumpOf === 'pine' ? 'pine' : 'maple'] : 1.0,
                  seat: true, shadow: true, layer: WorldLayers.STANDING_PROP,
                  after: (s, o) => { if (o._stumpOf && o.crown_color) s.setTint(_crownTint(o.crown_color)); } },
    // Temples use their entire source polygon; no house sprite covers the runes.
    temple: { key: null, layer: WorldLayers.GROUND_DECAL },
    shrine_spirit: {
      key: 'shrine_spirit',
      frame: () => { const art = SpriteLayout.SHRINE_SPIRIT_ART; return Math.floor(performance.now() / art.frameMs) % art.frames; },
      scale: () => SpriteLayout.SHRINE_SPIRIT_ART.scale,
      origin: [0.5, 0.5], seat: true, seatFrame: 0,
      after: s => s.setAlpha(SpriteLayout.SHRINE_SPIRIT_ART.alpha),
    },
    // Water scenery is drawn separately from tappable objects.
    // Connected wall tiles preserve frame alignment, including off-center corners.
    // Seating by trimmed art would move their endpoints away from adjacent cells.
    zone_prop: { key: o => o.variant === 1 ? 'selected_grave_pillar' : 'zone_objects', frame: o => o.variant === 1 ? 0 : o.variant, scale: 4 / 3, origin: [0.5, 0.5], seat: true },
    stronghold_wall: { key: 'stronghold_wall', frame: o => o.variant, scale: 4 / 3, origin: [0.5, 0.5], seat: false },
    reef_coral: { key: 'reef_coral', frame: o => o.variant, scale: 4 / 3, origin: [0.5, 0.5], seat: true },
    // Houses pick their texture by role — the generic 'house' frame stays as the
    // fallback for plain residential. Themed sprites (Objects/Houses/):
    //   - Home          → no sprite  (the player's house: building_overlay.js)
    //   - blacksmith    → blacksmith
    //   - trader        → trader
    //   - fort tier 11  → fort       (the hall inside the overlay's palisade rim)
    // The 'house' texture is a tileset with a registered 'front' sub-frame; the
    // themed PNGs are single-image, so frame must be undefined for them. Tint is
    // suppressed for themed houses (see the `themedHouse` flag below).
    house:  {
      key: (o, scene, pass) => Render.proceduralHouse(o, scene) ? null : _houseKey(o, scene, pass),
      frame: _houseFrame,
      layer: (o, scene, pass) => _houseRole(o, scene, pass) === 'wreck' && !Render.hiveSpec(o, scene) ? WorldLayers.GROUND_DECAL : WorldLayers.STANDING_PROP,
      scaleYMul: (o, scene, pass) => _houseRole(o, scene, pass) === 'wreck' && !Render.hiveSpec(o, scene) ? 0.4 : 1,
      // Every building stands its bottom-middle on its footprint's centre of
      // mass (_houseFootPx): the object sits on the footprint cell nearest
      // that point, so the art is nudged by the remainder.
      origin: [0.5, 1.0],
      dxPx: (o) => _houseFootPx(o).x,
      dyPx: (o) => _houseFootPx(o).y,
      scale: _houseScale,
    },
    // Castle turret records drive gameplay only; there is no legacy sprite fallback.
    tower: { key: () => null },
    // Placed scarecrow — 48×48 image, centred in its cell (origin 0.5,0.5, no
    // foot nudge). The trimmed art is 43×39 (the PNG bakes a 39%-alpha shadow
    // under the feet), so scale 0.6 puts it at ~26×23px, inside its single cell.
    // That baked shadow IS its contact shadow: no `shadow` row, or the ellipse
    // would double it, centred under the bake rather than the feet.
    _scarecrow: { key: 'scarecrow', origin: [0.5, 0.5], scale: 0.6, seat: true },
    furniture: { key: 'furniture', frame: furnitureFrame,
      // The 16px crop starts near the north edge and roots in the pot's soil.
      planterCrop: { scale: 1, originY: 0, dyPx: () => -CELL_PX * 0.5 + 3 },
      origin: [0.5, 0.5], scale: FURNITURE_SCALE, seat: true,
      seatFoot: o => furnitureSpec(o)?.seatFoot,
      layer: o => ['flat', 'basin'].includes(furnitureSpec(o)?.height) ? WorldLayers.GROUND_DECAL : null,
      flipX: o => !!(furnitureSpec(o)?.flip && o.flip),
      after: (sprite, o) => sprite.setFlipX(!!(furnitureSpec(o)?.flip && o.flip)),
    },
    // The down pit uses only the lower half of its sheet, centred in the
    // cell. The standalone up ladder keeps its full image.
    staircase: { key: (o) => o.elevator ? 'progression_tiles' : (o.dir === 'up' ? 'stair_up' : 'stair_down'),
                 layer: (o) => !o.elevator && o.dir !== 'up' ? WorldLayers.GROUND_DECAL : WorldLayers.STANDING_PROP,
                 frame: (o, scene) => o.elevator ? (Elevators.isRepaired(scene?.save) ? 1 : 0) : (o.dir === 'up' ? '__BASE' : 'down'),
                 origin: [0.5, 0.5], scale: 1.0 },
    // Placed campfire — 16×32 art, foot-anchored near the logs so the flame
    // rises up out of the cell (like a small tree). The 6-frame sheet is cycled
    // by `frame` each render (~130 ms/frame) for a continuous flicker. scale 1.1
    // → ~18px wide, comfortably inside one 32px cell (QC: one-cell interactable).
    // Seat off the logs (seatFrame 0) so the flickering flame doesn't bob the
    // sprite vertically frame-to-frame; the flame still rises out the top.
    // Home's empty firepit is a step-over prop, just like its lit state.
    // Both share the cell centre and scale, so lighting it never moves it.
    _firepit: { key: 'firepit', groundAtOrigin: true, origin: [0.5, 0.5], scale: 1.1 },
    _fire: { key: 'bonfire',
             frame: () => Math.floor(performance.now() / 130) % 6,
             origin: [0.5, 0.82], scale: 1.1, seat: true, seatFrame: 0, shadow: true,
             // The logs' contact sits 2px above the art's bottom row.
             shadowInsetPx: 2 },
    // Native Rogue lamps share the gameplay list and restoration flag with
    // Lighting. Art is preloaded once; glow colour belongs to the emitter.
    _streetlamp: {
      key: (o) => typeof StreetLights !== 'undefined' ? StreetLights.key(o) : o.lit ? 'rogue_lamp' : 'rogue_lamp_unlit',
      frame: '__BASE', scale: (o) => typeof StreetLights !== 'undefined' ? StreetLights.scale(o) : 1.25, origin: [0.5, 0.5],
      seat: true, after: (sprite, o) => { if (typeof StreetLights !== 'undefined') StreetLights.after(sprite, o); },
    },
    // Standing flame pillar; stable seating keeps its base still as the flame flickers.
    torch: { key: 'torch',
             frame: () => Math.floor(performance.now() / 150) % 4,
             origin: [0.5, 1], scale: 1.1, seat: true, seatFrame: 0, shadow: true },
    // Per-polygon species — maple uses the original 32×48 sheet with the
    // variant->frame growth-stage pick. Pine uses its own sheets sliced 32×48 so
    // the WHOLE tree fits in one frame. Column 3 is a full mature green tree on
    // every species sheet. Origin is only the no-SpriteLayout fallback: the seat
    // pass places the art from its trimmed bounds.
    tree:   { key: (o) => {
                if (o._objectArt === 'dead_tree') return 'selected_dead_tree';
                if (o.species === 'pine')     return 'pine_tree';
                return 'trees'; // maple (default)
              },
              frame: (o) => {
                if (o._objectArt === 'dead_tree') return 0;
                return treeArtFrame(o);
              },
              origin: (o) => {
                return o.species === 'pine' ? [0.5, 0.92] : [0.5, 0.95];
              },
              // Growth artwork changes size; species scale stays constant.
              // Match the existing mature tree crown width (32px); retain native source pixels.
              scale: o => o._objectArt === 'dead_tree' ? treeScale(o) * 32 / 52 : treeScale(o),
              // Placement obeys the "one cell" rule via the seat pass (see the render
              // loop + src/sprite_layout.js): each tree is seated from its trimmed art
              // bounds so the trunk base sits 1px above the cell's bottom edge (or centred
              // when it fits) and the canopy rises into the tiles above, across species
              // sheets and size classes.
              seat: true, shadow: true,
              // The snag's crown spans 52px but its root mound only ~30, so a
              // crown-wide ellipse spilled past the roots and the tree floated.
              // Size the shadow to the mound (source px) and end it at the roots.
              shadowSpanSrcPx: o => o._objectArt === 'dead_tree' ? 40 : null,
              // Sampled crown colour → a subtle hue tint (DeepForest trees only).
              after: (s, o, scene) => {
                if (o.crown_color) s.setTint(_crownTint(o.crown_color));
              } },
    // Which look (trunk / crate / barrel / bike rack / produce stand / macro
    // stall / wagon) this object wears is loot.js's `chestLook`, the
    // same resolver the treasure ceremony asks for its hero icon. An opened chest never reaches the renderer (filtered
    // out above); clay pots retain their broken art (o._smashed, stamped
    // by the filter). Wooden barrels disappear when collected.
    chest:  { key: (o) => { const L = chestLook(o); return (L.barrel && o._smashed) ? L.smashedKey : L.texKey; },
              // The shared look selects chest tiers, stand awnings and contextual
              // containers; broken pots retain their selected ceramic colour.
              frame: (o) => { const L = chestLook(o); return L.barrel && o._smashed ? L.smashedFrame : L.frame; },
              // THE WAGON (a bus stop on an old trade road): 32×32 art, drawn at
              // WAGON_SCALE (~1.5 cells wide) and foot-anchored like the stall —
              // a structure, not a chest, so it is not seated; its wheels sit
              // on the POI cell's bottom edge and the body rises north over it.
              // Stand: 80×80 stall art, foot-anchored like a small house so its
              // body rises north over the POI cell.
              // A MACRO STALL (inn, chapel, apothecary, … — loot.js macroFor)
              // is drawn exactly as the stall is: its art shares market_stand's
              // 80×80 frame and box (x:[12,80) y:[0,70), feet on row 70), so
              // every stall number below holds for it (a structure, not seated).
              origin: (o) => { const L = chestLook(o);
                               return (L.stand || L.macro || L.wagon) ? [0.5, 1.0] : [0.5, 0.9]; },
              // Chest kinds and the market stall are drawn smaller than their sheet (they
              // crowded the cell) about the SAME centre: seated kinds (trunk chest, crates)
              // are re-centred by the seat pass, and the stall's dxPx/dyPx are derived for
              // its scale. Crates (box, 16×16) sit at CRATE_SCALE (16 × 0.88 = ~14px) so a
              // crate reads as a small prop; the gold chest uses CHEST_SCALE (~18px wide).
              // The stall is a structure, not a chest. Wooden barrels fill 16px; clay pots draw at CLAY_POT_SCALE.
              // The shared spec also sizes the map-review artwork.
              scale: (o) => { const L = chestLook(o);
                              return L.wagon ? WAGON_SCALE : ((L.stand || L.macro) ? 0.54
                                : (L.barrel ? (L.texKey === 'barrel' ? BARREL_SCALE : CLAY_POT_SCALE * (o._smashed ? 1 : 1.5)) : (L.bike ? SMALL_POI_SCALE : (L.box ? CRATE_SCALE : SpriteLayout.CHEST_SCALE)))); },
              // Produce stands are foot-anchored (not seated), so origin 0.5 centres the
              // FRAME box, but market_stand.png's opaque pixels are x:[12,80] in the 80px
              // frame. -3.24 (= 6px frame offset × 0.54 scale) centres the art; +3 on top per
              // playtest so the stall reads centred over its POI cell. Both terms must be
              // re-derived whenever the scale changes.
              // The macro art is centred in the same 12..80 box (trimmed centres
              // x 45.5..46 against the stall's 46), so the stall's -0.24 holds.
              dxPx: (o) => { const L = chestLook(o); return (L.stand || L.macro) ? -0.24 : 0; },
              // The crate is foot-anchored (origin y 0.9) but must sit CENTRED in its cell,
              // so the anchor is pushed down by (0.9-0.5)·16·scale. This is only the
              // fallback — the seat pass below recomputes it from the trimmed art bounds
              // (src/sprite_layout.js).
              // Stand: every market_stand frame has 10 transparent rows under the art
              // (y:[0,70) of 80); at scale 0.54 the art centre sits at 19.3
              // (= 45px art-centre-above-anchor × 0.54 - 5).
              dyPx: (o) => { const L = chestLook(o);
                             return L.wagon ? WAGON_DY_PX() : ((L.stand || L.macro) ? 19.3 : (L.box ? 0.4 * 16 * CRATE_SCALE : 0)); },
              // Plain chests + crates obey the "one cell" rule (centred); produce
              // stands, macro stalls and the wagon are structure-like and stay foot-anchored.
              seat: (o) => { const L = chestLook(o); return !L.stand && !L.macro && !L.wagon; },
              shadow: true },
    fruittree: { key: (o) => `${o.species === 'worldpeach' ? 'worldpeach' : 'apple'}_tree`,
              frame: (o, scene, pass) => {
                const fr = _ftSpec(o), state = _ftState(o, scene, pass);
                // Regrowth blossoms use mature artwork without restarting sapling growth.
                if (state.blossoming) return fr.blossom;
                return o.planted ? fr.grow[state.stage] : fr.mature;
              },
              origin: [0.5, 0.95],
              scale: (o, scene, pass) => {
                const base = 0.85;
                // Planted saplings start clearly visible (0.7) and grow to the mature
                // wild-tree size (1.0×base) over their 4 stages.
                if (o.planted) return base * (0.7 + 0.075 * _ftStage(o, scene, pass));  // 0.7→1.0
                // Wild fruit trees always render at full (mature) size — their
                // o.size crown class no longer shrinks them.
                return base;
              },
              // Fruit trees stand 10% taller than their width — stretch Y only.
              // The seat pass measures the stretched art so the trunk base
              // still lands 1px above the cell edge.
              scaleYMul: 1.10,
              // Placement obeys the "one cell" rule (seat pass, src/sprite_layout.js).
              seat: true, shadow: true,
              after: (s, o, scene, pass) => {
                // Hand the fruit pass everything it needs to hang this tree's fruit on it,
                // measured off the sprite as just drawn (position, origin and scale are final
                // by now). A picked tree simply contributes nothing.
                if (!_ftBearing(o, scene, pass)) return;
                const src = inventoryIconSource(o.species);
                if (!src || !scene.textures.exists(src.sheet)) return;
                const SL = (typeof window !== 'undefined' && window.SpriteLayout) || null;
                const off = SL && SL.fruitCrownOffset
                  ? SL.fruitCrownOffset(s.texture.key, s.frame.name,
                                        s.originX, s.originY, s.scaleX, s.scaleY)
                  : null;
                if (!off) return;
                // Ripe fruit waiting to be drawn ON its tree — the fruit pass
                // drains the pass's list after the object pool has rendered.
                pass.fruitList.push({
                  key: src.sheet, frame: src.frame ?? 0, treeSprite: s,
                  x: s.x + off.dxPx, y: s.y + off.dyPx,
                  // The fruit is drawn at the TREE's scale (scaleX, not scaleY: the tree's
                  // 1.10 Y stretch is a tree thing; a stretched apple is an egg).
                  scale: s.scaleX,
                  // Painter rule: immediately above its OWN tree, and still
                  // under anything in a lower screen row (see the z-order
                  // pass — world depths are the integers 0..n).
                  depth: s.depth + 0.5,
                });
              } },
    sandboxprop: { key: o => SandboxArt.propKey(o),
      scale: (o, scene) => SandboxArt.propScale(o, scene),
      origin: [0.5, 1], dyPx: 15, shadow: true },
    mineralrock: { key: mineralRockArtKey, frame: mineralRockArtFrame,
              origin: [0.5, 0.5],
              scale: mineralRockArtScale,
              seat: true, shadow: true },
    // STREET VARIANT PROPS (src/street_variants.js). Ordinary 16px props draw
    // at 1.6; approved 24px ground spikes draw at 4/3. All seat in one cell.
    // Waystones are carved standing stones at the plain rock's pixel scale.
    // Their per-draw material hook swaps in the lit frame while the cached
    // geometry remains immutable. The tar pit
    // and the iron stakes are the Burned Row's hazards (they SLOW the body —
    // app.js _bodyHold), the stakes standing, the tar lying flat (no shadow).
    waystone: { key: 'waystone', frame: 0, origin: [0.5, 0.5], scale: ROCK_VARIANT_ART.smallScale, seat: true, shadow: true, after: Render.setWaystoneMaterial },
    stakes:   { key: 'approved_charred_stakes', frame: 0, origin: [0.5, 0.5], scale: 4 / 3, seat: true, shadow: true },
    ground_hole: { key: 'cave_chasm', frame: o => o._chasmMask ?? 15, origin: [0.5, 0.5], scale: 1, seat: false, layer: WorldLayers.GROUND_DECAL },
    // UNDERGROUND STREET SCATTER (src/underground.js decorate): the triple
    // stalagmites prop and an inert poison vent, 24px art at one cell like
    // the stakes. A vent lies flat; the stalagmites stand and cast a shadow.
    bone_cache: { key: 'bone_cache', frame: 0, origin: [0.5, 0.5], scale: 1.6, seat: true, layer: WorldLayers.GROUND_DECAL },
    stalagmites: { key: 'cave_props', frame: 1, origin: [0.5, 0.5], scale: 4 / 3, seat: true, shadow: true },
    inactive_poison_vent: { key: 'poison_vent_inactive', frame: 0, origin: [0.5, 0.5], scale: 4 / 3, seat: true, layer: WorldLayers.GROUND_DECAL },
    tar:      { key: 'tar',      frame: 0, origin: [0.5, 0.5], scale: 1.6, seat: true, layer: WorldLayers.GROUND_DECAL },
    // POI PROPS (worldgen.js). A NOTICE BOARD (an information POI) stands like
    // other low props and reads a Book page (INTERACTABLES.infoboard);
    // a GATE POST is one of the pair either side of a gate — scenery marking
    // the spawn point a foe rises from each day (lairs.js 'gate' tier). Not
    // tappable: no interactable row matches 'gatepost'.
    // A ROADSIDE FINGERPOST (street_variants.js, StreetSigns) is drawn as
    // retained solids (Render.drawRoadSignMeshes, like the crates), so this
    // row supplies only its contact shadow and the sprite fallback: the post
    // alone, baked from StreetSigns.ART (textures.js makeRoadSignTextures).
    roadsign: { key: 'roadsign_post', frame: 0, origin: [0.5, 0.5], scale: 1, seat: true, shadow: true },
    infoboard: { key: 'signpost', frame: 0, origin: [0.5, 0.5], scale: 1.6, seat: true, shadow: true },
    // A message bottle on the waterline (src/scenic.js) lies on the sand:
    // the old tide crop's 16px art, no contact shadow.
    bottle: { key: 'bottle', frame: 0, origin: [0.5, 0.5], scale: 1.36, seat: true },
    gatepost:  { key: 'gatepost', frame: 0, origin: [0.5, 0.5], scale: 1.6, seat: true, shadow: true },
    // INFLUENCE ZONE PROPS (src/zones.js). Headstones may raise a ghost or
    // pay a one-off find. Plain grove shrines use the cell-seated votive,
    // giving the daily gift and light (Lighting.KINDS.shrine).
    hive: { key: 'beehive', frame: 0, origin: [0.5, 0.5], scale: 2, seat: true, shadow: true },
    headstone:    { key: 'selected_grave_pillar', frame: 0, origin: [0.5, 0.5], scale: 4 / 3, seat: true, shadow: true },
    grove_shrine: {
      key: o => SpriteLayout.groveShrineArt(o).key,
      frame: o => SpriteLayout.groveShrineArt(o).frame,
      scale: o => SpriteLayout.groveShrineArt(o).scale,
      origin: [0.5, 0.5], seat: o => o._shrineArt !== 'shipwreck', shadow: true,
    },
    // A VIEWPOINT's scope (src/scenic.js — generated 16×24 placeholder):
    // its daily gift, the first vista's relic, its
    // story, and the rest ring its light shows (Lighting.KINDS.vista).
    vista_scope:  { key: 'vista_scope',  frame: 0, origin: [0.5, 0.5], scale: 1.6, seat: true, shadow: true },
    // Stone well — decorative landmark for OSM amenity=fountain points. Tap
    // refills the watering can (interact.js). scale 0.9 draws the 30px frame at
    // ~27px, inside its one cell (QC rule); the seat pass centres it there off
    // the art's real bounds, which is what the well's off-centre content
    // (x:[2..30) of a 30-wide frame) needs and what an origin cannot give it.
    // frame 0 is the well without the hoist arm (assets.js slices the sheet at
    // 30px); it is set explicitly because pool sprites are shared with
    // multi-frame sheets and would otherwise keep a stale frame index.
    well:   { key: 'well', frame: 0, origin: [0.5, 0.5], scale: 0.9, seat: true, shadow: true },
    // Ground stack — an item id + qty sitting on the map. Texture +
    // frame come from groundStackArt(itemId): the item's inventory icon, so
    // any item can sit on the ground without per-kind plumbing (items.js
    // GROUND_STACK_ART).
    groundstack: {
      layer: WorldLayers.GROUND_DECAL,
      key: (o) => (groundStackArt(o.itemId) || {}).sheet || 'wood',
      frame: (o) => {
        // Quantity remains on the stack record; it does not change its artwork.
        return (groundStackArt(o.itemId) || {}).frame ?? 0;
      },
      // Dropped inventory art lies flat on the ground and follows its heading.
      origin: [0.5, 0.5], scale: GROUND_STACK_ART.scale,
    },
  };
  // Resolve once per draw pass: animated frames, seating and shadow geometry
  // all use the same appearance. Nothing is cached on the world object.
  const resolveAppearance = (o, pass) => {
    let spec = RENDER_SPEC[o.kind];
    if (!spec) return null;
    const { scene } = pass;
    // Zone-local appearances retain the existing object behavior and hooks.
    if (o.kind !== 'mineralrock' && Number.isInteger(o._zoneObjectFrame)) spec = { ...spec, key: o._zoneObjectFrame === 1 ? 'selected_grave_pillar' : 'zone_objects',
      frame: o._zoneObjectFrame === 1 ? 0 : o._zoneObjectFrame,
      scale: 4 / 3, origin: [0.5, 0.5], seat: true };
    if (typeof WorldArtProfile !== 'undefined') spec = WorldArtProfile.spec(o, scene, spec);
    const texKey = typeof spec.key === 'function' ? spec.key(o, scene, pass) : spec.key;
    if (texKey == null && o.kind === 'house' && Render.proceduralHouse(o, scene)) {
      const foot = _houseFootPx(o);
      return { spec, visible: false, groundGeometry: true, dxPx: foot.x, dyPx: foot.y };
    }
    if (texKey == null || !scene.textures.exists(texKey)) return { spec, visible: false };
    const frameVal = typeof spec.frame === 'function' ? spec.frame(o, scene, pass) : spec.frame;
    const scl = typeof spec.scale === 'function' ? spec.scale(o, scene, pass) : spec.scale;
    const origin = typeof spec.origin === 'function' ? spec.origin(o, scene, pass) : spec.origin;
    const scaleYMul = typeof spec.scaleYMul === 'function' ? spec.scaleYMul(o, scene, pass) : (spec.scaleYMul || 1);
    let dyPx = typeof spec.dyPx === 'function' ? spec.dyPx(o, scene, pass) : (spec.dyPx || 0);
    let dxPx = typeof spec.dxPx === 'function' ? spec.dxPx(o, scene, pass) : (spec.dxPx || 0);
    const wantSeat = typeof spec.seat === 'function' ? spec.seat(o, scene, pass) : spec.seat;
    const SL = (typeof window !== 'undefined' && window.SpriteLayout) || null;
    let foot = null;
    const layer = (typeof spec.layer === 'function' ? spec.layer(o, scene, pass) : spec.layer)
      || WorldLayers.forObject(o);
    const contactSeat = layer !== WorldLayers.GROUND_DECAL && layer !== WorldLayers.GROUNDCOVER
      && wantSeat !== false && !spec.groundAtOrigin && o.kind !== 'house' && o.kind !== 'tower';
    if ((wantSeat || contactSeat) && SL) {
      // Animated sheets use stable bounds so neither art nor shadow bobs.
      const bframe = spec.seatFrame !== undefined ? spec.seatFrame : (frameVal ?? 0);
      const frame = scene.textures.getFrame?.(texKey, frameVal);
      const asset = typeof ASSETS !== 'undefined' ? ASSETS[texKey] : null;
      const fw = frame?.width || asset?.frameWidth, fh = frame?.height || asset?.frameHeight;
      const bounds = SL.ART_BOUNDS[`${texKey}:${bframe}`]
        || (contactSeat && fw && fh ? { fw, fh, minX: 0, minY: 0, maxX: fw, maxY: fh } : null);
      // Mirror the seating bounds with the art so asymmetric frames stay in
      // their own cell after a placed object's orientation changes.
      const flipped = typeof spec.flipX === 'function' ? spec.flipX(o, scene, pass) : spec.flipX;
      const bb = bounds && flipped ? { ...bounds, minX: bounds.fw - bounds.maxX, maxX: bounds.fw - bounds.minX, baseX: bounds.fw - bounds.baseX } : bounds;
      if (bb) {
        const seatFoot = typeof spec.seatFoot === 'function' ? spec.seatFoot(o, scene, pass) : spec.seatFoot;
        const seat = contactSeat
          ? SL.contactSeat(bb, origin[0], origin[1], scl, scl * scaleYMul, layer === WorldLayers.STEP_OVER_PROP)
          : SL.seatInCell(bb, origin[0], origin[1], scl, scl * scaleYMul, CELL_PX, seatFoot);
        dxPx = seat.dxPx; dyPx = seat.dyPx;
        const artH = (bb.maxY - bb.minY) * scl * scaleYMul;
        foot = { w: (bb.maxX - bb.minX) * scl,
          footFromCentre: contactSeat ? seat.footFromCentre : Number.isFinite(seatFoot) ? (seatFoot - 0.5) * CELL_PX
            : artH <= CELL_PX ? artH / 2 : CELL_PX / 2 - 1 };
        // Low rocks rest over their contact ellipse. Centering the ellipse
        // on the bottom edge makes it protrude below the stone like a gap.
        // Keep the true art foot for depth sorting; inset only the shadow.
        if (o.kind === 'mineralrock' || o.kind === 'waystone') foot.shadowInsetPx = Math.max(8, foot.w * 0.9) * SHADOW_LOOK.prop.aspect / 2;
        // A row may lift its contact shadow a few px (spec.shadowInsetPx).
        else if (spec.shadowInsetPx) foot.shadowInsetPx = spec.shadowInsetPx;
        // A row whose ground contact is narrower than its art names that span;
        // the ellipse then ends at the art's bottom instead of spilling below.
        const span = typeof spec.shadowSpanSrcPx === 'function' ? spec.shadowSpanSrcPx(o, scene, pass) : spec.shadowSpanSrcPx;
        if (span) {
          foot.w = span * scl;
          const artBottom = dyPx + (bb.maxY - origin[1] * bb.fh) * scl * scaleYMul;
          foot.shadowInsetPx = foot.footFromCentre + Math.max(8, foot.w * 0.9) * SHADOW_LOOK.prop.aspect / 2 - artBottom;
        }
      }
    }
    // A piece hung on another prop (a fingerpost's board) sorts and turns by
    // the contact its row names, never by its own art, which never touches
    // the ground; it casts no shadow, so the ellipse width is moot.
    const hung = typeof spec.footFromCentre === 'function' ? spec.footFromCentre(o, scene, pass) : spec.footFromCentre;
    if (hung != null) foot = { w: 0, footFromCentre: hung };
    if (foot && Render.hasShrineFooting(o)) {
      const lift = SHRINE_PAD.seatLiftPx * CELL_PX / SHRINE_PAD.sizePx;
      dyPx -= lift;
      foot.footFromCentre -= lift;
    }
    return { spec, visible: true, texKey, frameVal, scl, origin, scaleYMul, dxPx, dyPx, foot, layer };
  };
  return { RENDER_SPEC, resolveAppearance, _houseRole, _houseKey, _houseScale, _houseBaseScale, _houseArtH, _houseFootPx, _houseArtMidPx };
})();

// A pass owns its scene, role cache, clock and fruit output. Keeping them in
// closures lets live rendering and art-review scenes interleave safely. Spec
// callbacks use (object, scene, pass), and after hooks add pass as argument 4.
Render.objectAppearance = function (scene, houseRoles) {
  const pass = { scene, houseRoles, fruitNow: Date.now(), fruitList: [] };
  const bind = fn => o => fn(o, scene, pass);
  return Object.assign(pass, {
    RENDER_SPEC,
    resolveAppearance: o => resolveAppearance(o, pass),
    _houseRole: bind(_houseRole), _houseKey: bind(_houseKey),
    _houseScale: bind(_houseScale), _houseBaseScale: bind(_houseBaseScale),
    _houseArtH: bind(_houseArtH), _houseArtMidPx: bind(_houseArtMidPx),
  });
};

// Generated records in these rows keep their appearance inputs for their
// lifetime. Cache the resolved texture/frame/seat tuple by object identity, so
// strolling does not repeat texture lookups and ART_BOUNDS seating for every
// visible prop. Stateful rows (houses, chests, planted fruit trees, animated
// fires/torches and connected-art overrides) deliberately resolve every pass.
// The non-enumerable stamp never enters saves, spreads or deterministic data;
// its scene token prevents a review scene from reusing another scene's tuple.
const CACHED_APPEARANCE_KINDS = new Set([
  'zone_prop', 'reef_coral', 'tree', 'mineralrock', 'waystone', 'stakes', 'tar', 'stalagmites', 'inactive_poison_vent',
  'roadsign', 'infoboard', 'bottle', 'gatepost', 'hive', 'headstone', 'vista_scope', 'well',
  'groundstack',
]);
Render.objectAppearanceIsStable = function objectAppearanceIsStable(object, art) {
  return !art && CACHED_APPEARANCE_KINDS.has(object.kind)
    // Authored planted trees advance through growth frames on the clock.
    && !(object.kind === 'tree' && object.planted_t);
};
Render.resolveObjectAppearance = function resolveObjectAppearance(pass, object, art) {
  const { scene } = pass;
  const cacheable = Render.objectAppearanceIsStable(object, art);
  if (cacheable) {
    const owner = scene._objectAppearanceOwner || (scene._objectAppearanceOwner = {});
    const prior = object._renderAppearance;
    if (prior?.owner === owner) return prior.appearance;
    scene._appearanceResolveCount = (scene._appearanceResolveCount || 0) + 1;
    const appearance = pass.resolveAppearance(object);
    // A texture may be registered lazily. Do not make an early miss permanent.
    if (appearance?.visible) Object.defineProperty(object, '_renderAppearance', {
      value: { owner, appearance }, writable: true, configurable: true,
    });
    return appearance;
  }
  scene._appearanceResolveCount = (scene._appearanceResolveCount || 0) + 1;
  return pass.resolveAppearance(art ? { ...object, ...art } : object);
};
