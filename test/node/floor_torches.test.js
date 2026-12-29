// Torches you can pick up: the Torch consumable lying on the first cave
// level's floor (worldgen.js caveFloorTorches) — one at the foot of every
// up-ladder, where a descent lands, and a few dozen strewn over the rest —
// plus the roadside box's themed supply group (loot_contexts.js 'chest:lowtier').
// The floor ones are `torch` WILDPLANTS, so they ride the lane every floor
// pickup already walks: generated, drawn by CROP_SPRITE, picked by the
// wildplant tap, remembered only as an id in save.picked.

(function () {

const CAVE_FLOOR = WorldGen.T.CAVE_FLOOR, CAVE_WALL = WorldGen.T.CAVE_WALL;
const TILE_M = 400, TX = 3, TY = 5, N = 64;
const centre = (lix, liy) => {
  const m = TILE_M / N;
  return { x: TX * TILE_M + (lix + 0.5) * m, y: TY * TILE_M + (liy + 0.5) * m };
};
const cellOf = (o) => {
  const m = TILE_M / N;
  return { lix: Math.floor((o.x - TX * TILE_M) / m), liy: Math.floor((o.y - TY * TILE_M) / m) };
};
const floorGrid = () => new Uint8Array(N * N).fill(CAVE_FLOOR);
const upStair = (lix, liy) => ({ kind: 'staircase', dir: 'up', ...centre(lix, liy), id: `stair_up_1_${lix}_${liy}` });
const downStair = (lix, liy) => ({ kind: 'staircase', dir: 'down', ...centre(lix, liy), id: `stair_down_1_${lix}_${liy}` });

function lay(depth, objects, grid = floorGrid(), occupied) {
  const occ = occupied || new Set(objects.map((o) => { const c = cellOf(o); return c.liy * N + c.lix; }));
  const wps = [];
  WorldGen.caveFloorTorches(objects, grid, N, TX, TY, TILE_M, depth, wps, occ);
  return { wps, occ };
}

test('floor torches: every up-ladder on level 1 has a torch lying beside it', () => {
  const stairs = [upStair(10, 10), upStair(40, 50), downStair(20, 20)];
  const { wps } = lay(1, stairs);
  for (const s of stairs.filter((o) => o.dir === 'up')) {
    const t = wps.find((w) => w.id === `ctorch_${s.id}`);
    assert.truthy(t, `a torch keyed on ${s.id}`);
    const a = cellOf(s), b = cellOf(t);
    assert.eq(Math.max(Math.abs(a.lix - b.lix), Math.abs(a.liy - b.liy)), 1,
      'on the next cell, within reach of where the descent lands — never on the ladder itself');
  }
  assert.falsy(wps.some((w) => w.id === 'ctorch_stair_down_1_20_20'), 'the way DOWN gets none of its own');
});

test('floor torches: a density candidates, on free floor, as the Torch item', () => {
  const grid = floorGrid();
  for (let i = 0; i < N * N; i += 4) grid[i] = CAVE_WALL;
  const taken = new Set([5 * N + 5, 6 * N + 6]);
  const before = new Set(taken);
  const { wps, occ } = lay(1, [], grid, taken);
  const strewn = wps.filter((w) => !w.id.startsWith('ctorch_stair_'));
  const full = lay(1, []).wps;
  assert.gt(full.length, 0, 'fixture has density candidates');
  assert.eq(strewn.map(w => w.id).join(), full.filter(w => {
    const c = cellOf(w), i = c.liy * N + c.lix;
    return grid[i] === CAVE_FLOOR && !before.has(i);
  }).map(w => w.id).join(), 'blocking cells removes candidates without quota refill');
  const ids = new Set();
  for (const w of wps) {
    assert.eq(w.kind, 'wildplant', 'a floor pickup, not a wall-torch object');
    assert.eq(w.crop, 'torch', 'crop');
    assert.eq(wildplantOutput(w.crop), 'torch', 'picking one hands over the Torch consumable');
    assert.eq(ITEM_BY_ID.torch.kind, 'supply', 'which is the usable item');
    const { lix, liy } = cellOf(w);
    assert.eq(grid[liy * N + lix], CAVE_FLOOR, 'on floor');
    assert.falsy(before.has(liy * N + lix), 'never on a cell something already holds');
    assert.falsy(ids.has(w.id), 'ids unique'); ids.add(w.id);
  }
  assert.eq(occ.size, before.size + wps.length, 'each claims its cell');
});

test('floor torches: sewer and preserved natural cave only', () => {
  assert.gt(lay(2, [upStair(10, 10)]).wps.length, 0, 'natural cave keeps its floor torches');
  for (const d of [0, 3, 4, 5, 6, 7]) {
    assert.eq(lay(d, [upStair(10, 10)]).wps.length, 0, `none on level ${d}`);
  }
});

test('floor torches: the same tile lays the same torches, with positional ids', () => {
  const a = lay(1, [upStair(12, 30)]).wps.map((w) => w.id).join(',');
  const b = lay(1, [upStair(12, 30)]).wps.map((w) => w.id).join(',');
  assert.eq(a, b, 'a rebuilt or re-rasterized level is identical, so save.picked keeps applying');
  for (const w of lay(1, []).wps) {
    const { lix, liy } = cellOf(w);
    assert.eq(w.id, `ctorch_1_${TX}_${TY}_${lix}_${liy}`, 'depth + tile + cell, never a counter');
  }
});

test('floor torches: rolled LAST, so no level already walked rearranges', () => {
  const src = WORLDGEN_SRC;
  const start = src.indexOf('async function loadCaveTile(');
  const body = src.slice(start, src.indexOf('\n  }\n', start));
  assert.truthy(/for \(const row of CAVE_PASSES\) yield\* runCavePassSteps\(row, level\);/.test(body), 'loadCaveTile lays the table (CAVE_PASSES) in order');
  assert.truthy(/const level = cavePassLevel\(grid, N, x, y, tileEdgeM, depth, ambientOccupied, \{ objects, wildplants, spawnWhy \}\);/.test(body),
    'into the level\'s wildplants');
  const order = WorldGen.CAVE_PASSES.map(r => r.id);
  const at = order.indexOf('floorTorches');
  assert.gt(at, 0, 'a row of the table');
  for (const pass of ['rocks', 'mushrooms', 'rings', 'wallTorches', 'coins', 'treasureMarks']) {
    assert.gt(at, order.indexOf(pass), `after ${pass}`);
  }
});

test('floor torches: drawn with the Torch\'s own icon, off a sheet the renderer loads', () => {
  const ov = CROP_SPRITE.torch;
  assert.truthy(ov && ov.custom, 'a custom-sheet crop');
  const assets = new Function('window', 'EnemyRoster', 'SpriteLayout', ASSETS_SRC + '\nreturn ASSETS;')({}, EnemyRoster, SpriteLayout);
  const alias = assets[ov.sheet];
  const frame = wildplantFrame({ crop: 'torch', id: 'ctorch_1_0_0_1_1' });
  const icon = inventoryIconSource('torch');
  assert.eq(alias.kind, 'atlas-alias');
  assert.eq(alias.atlasKey, icon.sheet, 'world alias shares the inventory master');
  assert.eq(alias.path, SelectedItemArt.url);
  const rect = alias.frameRects[frame];
  assert.eq(rect.x, icon.frame % SelectedItemArt.cols * 16);
  assert.eq(rect.y, Math.floor(icon.frame / SelectedItemArt.cols) * 16);
  assert.eq(rect.width, 16);
  assert.eq(rect.height, 16);
});

test('floor torches: a tap picks up a loose torch once; a grove\'s standing flame stays put', () => {
  const original = globalThis.WorldGen;
  const handler = TAP_HANDLERS.find((h) => h.name === 'wildplant');
  const tap = (extra) => {
    const plant = { kind: 'wildplant', crop: 'torch', id: 'ctorch_1_0_0_2_2', x: 2.5, y: 2.5, ...extra };
    const save = { picked: [], energy: 100, relics: {} }, flashes = [];
    globalThis.WorldGen = { ...original, forEachItem: (layer, cb) => { if (layer === 'wildplants') cb(plant); } };
    const scene = makeGridScene({ save, flash: (m) => flashes.push(m) });
    for (let i = 0; i < 2; i++) handler.try({ scene, save, wm: { x: 2.5, y: 2.5 }, sx: 0, sy: 0 });
    return { held: scene.invCount('torch'), picked: save.picked, flashes };
  };
  try {
    const loose = tap({});
    assert.eq(loose.held, 1, 'one Torch, not two');
    assert.eq(loose.picked.join(), 'ctorch_1_0_0_2_2');
    const flame = tap({ _streetArt: 'flame_pillar' });
    assert.eq(flame.held, 0);
    assert.eq(flame.flashes[0], 'Cannot pick this up.');
  } finally { globalThis.WorldGen = original; }
});

// ── The lowtier roadside box ───────────────────────────────────────────────

function xorRng(seed) {
  let x = (seed >>> 0) || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}

test('roadside chest: every tier stays with supplies, minerals, cash, furniture and the equipment lane', () => {
  assert.eq(ChestThemes.themes.roadside.weights.supplies, 36);
  assert.inRange(ChestThemes.weights('roadside', 1).supplies, 36 * 76 / 80 - 1e-9, 36 * 76 / 80 + 1e-9, 'the T1 equipment lane takes 4 of the 80 non-furniture points');
  const supplyIds = new Set(['torch', 'rope', 'trap_disarm_kit', 'throwing_spear', 'barricade', 'sugar_potion', 'blank_scroll', 'javelin', 'renovation_permit', 'evertorch']);
  for (const tier of [1, 2, 3, 5]) {
    const rng = xorRng(0x70C4 + tier);
    let supplies = 0, torches = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const r = pickReward('chest:lowtier', { relics: {}, armor: {} }, rng, { tier });
      assert.truthy(r, 'every roadside roll resolves');
      if (r.group === 'supplies') {
        supplies++;
        if (r.kind === 'relic') {
          assert.eq(tier, 2, 'only T2 supplies introduce alternate weapons');
          assert.eq(r.tier, 1, 'supply weapons are always Rusty');
          assert.includes(['dagger', 'lance', 'musket'], r.slot);
          continue;
        }
        assert.eq(r.kind, 'item');
        assert.truthy(supplyIds.has(r.id), `roadside supply ${r.id}`);
        assert.eq(ITEM_BY_ID[r.id].kind, 'supply');
        assert.inRange(r.qty, 1, 5, 'supplies keep their stack cap');
        if (r.rolledTier === 1) assert.eq(ITEM_BY_ID[r.id].baseTier, 1, 'T1 supplies respect catalog rarity');
        if (r.id === 'torch') torches++;
      } else if (r.group === 'furniture') {
        assert.eq(ITEM_BY_ID[r.id].kind, 'furniture');
        assert.eq(r.qty, 1);
      } else if (r.group === 'materials') {
        assert.includes(['wood', 'rubble', 'flint_shard', ...Object.values(MINERAL_TIERS).map(row => row.barId)], r.id);
      } else if (r.group === 'bonusGear') {
        // The cross-theme equipment lane (ChestThemes.CHEST_GEAR).
        assert.truthy(r.kind === 'relic' || r.kind === 'armor' || r.kind === 'gold' || r.cls === 'unique_relic');
      } else if (r.group === 'plainBook') {
        // A T2 chest lends a fifth of its row to the Book (ChestThemes.BOOK_T2_SHARE).
        assert.eq(tier, 2, 'the Book joins the roadside row at tier 2 only');
        assert.eq(r.id, 'book', 'the Book itself, whatever the roll climbed to');
      } else {
        assert.eq(r.group, 'cash');
        assert.eq(r.kind, 'gold');
      }
    }
    const share = ChestThemes.weights('roadside', tier, { tier }).supplies / 100;
    assert.inRange(supplies / n, share - 0.03, share + 0.03, `T${tier}: supply share`);
    // About 27% after tier jackpots and the T1 equipment lane; allow sampling
    // variance when reward quantity changes consume a different number of
    // random draws.
    if (tier === 1) assert.inRange(torches / n, 0.22, 0.30, 'roadside T1 remains a dependable Torch source');
  }
});

})();
