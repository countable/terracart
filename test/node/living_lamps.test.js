// LIVING STREET LAMPS — a lit lamp remembers being visited.
//
//   · brightness: Streets.lampBrightness off save.lampVisits[id] — a visit
//     flares it to LAMP_BRIGHT_PEAK, it fades linearly to LAMP_DIM_FLOOR over
//     LAMP_FADE_MS, then goes out; quantised steps keep the lightmap stable;
//   · the credit: Streets.lampCredit — the lamp's metres x min(1, since / fade),
//     banked through app.js _bankStreetMetres (the restore sweep's own lane);
//   · walking paths lay lamps at LAMP_PATH_SPACING_M, each worth the street gap;
//   · the save is a DELTA map, pruned at the fade and capped;
//   · walking-path lamps provide no fauna population.
//
// The app.js passes are the SHIPPING methods lifted by run.js
// (__trailCounter: the sweep + _visitStreetLamps / _markLampsRestored /
// _bankStreetMetres; __streetLampPasses: _streetLampsForTile).
(function () {
const S = Streets;
const H = 3600 * 1000;
const T0 = 1e12;

test('living lamps: the dim curve — peak on a visit, off after a day, off by default', () => {
  assert.eq(S.LAMP_DIM_FLOOR, 0.5, 'dims toward 50% of base');
  assert.eq(S.LAMP_BRIGHT_PEAK, 1.5, 'a visit flares it to 150% of base');
  assert.eq(S.LAMP_FADE_MS, 24 * H, 'over 24 h');
  assert.eq(S.lampBrightness(undefined, T0), 0, 'never visited (or pruned) = unlit');
  assert.eq(S.lampBrightness(T0, T0), 1.5, 'just visited = 150%');
  assert.eq(S.lampBrightness(T0 - 12 * H, T0), 1.0, 'half a day on it is back at base');
  assert.eq(S.lampBrightness(T0 - 24 * H, T0), 0, 'a day on, extinguished');
  assert.eq(S.lampBrightness(T0 - 72 * H, T0), 0, 'and it stays there');
  let prev = Infinity;
  for (let h = 0; h <= 24; h += 0.25) {
    const b = S.lampBrightness(T0 - h * H, T0);
    assert.truthy(b <= prev + 1e-12, `never brightens as time passes (${h} h)`);
    prev = b;
  }
});

test('living lamps: brightness is QUANTISED to LAMP_BRIGHT_STEPS', () => {
  assert.eq(S.LAMP_BRIGHT_STEPS, 16);
  const seen = new Set();
  for (let m = 0; m <= 24 * 60; m += 7) {
    const b = S.lampBrightness(T0 - m * 60000, T0);
    const k = (b - S.LAMP_DIM_FLOOR) / (S.LAMP_BRIGHT_PEAK - S.LAMP_DIM_FLOOR) * S.LAMP_BRIGHT_STEPS;
    assert.inRange(k - Math.round(k), -1e-9, 1e-9, `step-aligned at ${m} min`);
    seen.add(b);
  }
  assert.eq(seen.size, S.LAMP_BRIGHT_STEPS + 1, 'sixteen steps between floor and peak');
  assert.eq(S.lampBrightness(T0 - 60000, T0), S.lampBrightness(T0, T0), 'a minute does not move it');
});

test('living lamps: the credit — three quarters of spacing x how dim, zero when just visited', () => {
  assert.eq(S.LAMP_CREDIT_SHARE, 0.75, 'a dark lamp pays 75% of its spacing');
  assert.eq(S.lampCredit(100, undefined, T0), 75, 'never visited: three quarters of the spacing');
  assert.eq(S.lampCredit(100, T0 - 24 * H, T0), 75, 'a day dark: the same');
  assert.eq(S.lampCredit(100, T0 - 48 * H, T0), 75, 'and no more than that however long');
  assert.inRange(S.lampCredit(100, T0 - H, T0), 75 / 24 - 1e-9, 75 / 24 + 1e-9, 'an hour: 1/24 of it');
  assert.eq(S.lampCredit(100, T0, T0), 0, 'standing next to it pays nothing');
  assert.eq(S.lampCredit(0, undefined, T0), 0, 'no spacing, no credit');
});

test('living lamps: WALKING PATHS lay lamps at half the spacing, each worth the street gap', () => {
  assert.eq(S.LAMP_PATH_SPACING_M, S.LAMP_SPACING_M / S.LAMP_PATH_SPACING_DIV, 'derived');
  assert.eq(S.LAMP_PATH_SPACING_DIV, 2, 'twice as close (the Book says so)');
  for (const c of ['footway', 'path', 'cycleway', 'pedestrian']) {
    assert.truthy(S.isWalkingPath({ class: c }), `${c} is a walking path`);
    assert.eq(S.lampLayFor({ class: c }).spacingM, S.LAMP_PATH_SPACING_M, `${c}: path spacing`);
  }
  assert.falsy(S.isWalkingPath({ class: 'minor' }), 'a street is not');
  assert.eq(S.lampLayFor({ class: 'minor' }).spacingM, S.LAMP_SPACING_M, 'a street keeps its spacing');
  assert.eq(S.lampLayFor({ class: 'footway' }, 50).spacingM, 50, 'a variant\'s own spacing wins');
  // Straight lines along x, in metres (mvtToM = 1).
  const line = (m) => [{ x: 0, y: 0 }, { x: m, y: 0 }];
  const along = (m, tags) => { const l = S.lampLayFor(tags); return S.lampsAlong(line(m), 1, l.spacingM, l.minLenM); };
  assert.eq(along(180, { class: 'minor' }).length, 5, 'a 180 m street: five lamps');
  assert.eq(along(180, { class: 'footway' }).length, 11, 'a 180 m path: eleven');
  // The path floor stays fixed: a crossing stub stands none.
  assert.eq(S.LAMP_PATH_MIN_LEN_M, 50);
  assert.eq(along(30, { class: 'footway' }).length, 0, 'a 30 m footway (a crossing) stands no lamp');
  assert.eq(along(49, { class: 'footway' }).length, 0, 'nor anything under the path floor');
  assert.eq(along(60, { class: 'footway' }).length, 4, 'a 60 m path stands four');
  // Per lamp: a path lamp is worth the gap it halves, so a km of path pays 2 km.
  assert.eq(S.lampCreditM(50, true), 100, 'a path lamp stands in for a street gap');
  assert.eq(S.lampCreditM(100, false), 100, 'a street lamp is its own gap');
  const perKm = (tags, path) => along(1000, tags).length * S.lampCreditM(1000 / along(1000, tags).length, path);
  assert.inRange(perKm({ class: 'minor' }, false), 999, 1001, 'a street pays ~1 km per km a day on');
  assert.inRange(perKm({ class: 'footway' }, true), 1999, 2001, 'a path ~2 km per km');
});

test('living lamps: the save is a pruned, bounded DELTA map', () => {
  const save = {};
  const L = { id: 'lamp_a', spacingM: 100 };
  assert.eq(S.visitLamp(save, L, T0), 100 * S.LAMP_CREDIT_SHARE, 'first visit pays the credit share of the spacing');
  assert.eq(save.lampVisits.lamp_a, T0, 'and stamps the time');
  assert.inRange(S.visitLamp(save, L, T0 + 1000), 75 * 1000 / S.LAMP_FADE_MS - 1e-12, 75 * 1000 / S.LAMP_FADE_MS + 1e-12, 'a second later: almost nothing');
  assert.eq(S.visitLamp(save, { id: 'lamp_b', spacingM: 80 }, T0, false), 0, 'a restore-lit lamp is stamped for nothing');
  assert.eq(save.lampVisits.lamp_b, T0);
  save.lampVisits.old = T0 - 25 * H;
  S.pruneLampVisits(save, T0);
  assert.falsy('old' in save.lampVisits, 'a record past the fade says nothing the absence does not — pruned');
  assert.truthy('lamp_a' in save.lampVisits, 'fresh ones stay');
  const big = { lampVisits: {} };
  for (let i = 0; i < S.LAMP_VISITS_MAX + 50; i++) big.lampVisits['l' + i] = T0 - H + i;
  S.pruneLampVisits(big, T0);
  assert.eq(Object.keys(big.lampVisits).length, S.LAMP_VISITS_MAX, 'capped');
  assert.falsy('l0' in big.lampVisits, 'the oldest go first');
  assert.truthy(('l' + (S.LAMP_VISITS_MAX + 49)) in big.lampVisits, 'the newest stay');
});

test('living lamps: the light carries the brightness as a STEADY gain in frameKey', () => {
  const sc = (bright) => {
    const s = { depth: 0, cellM: 5, save: { energy: 100 }, _lights: [], _streetLamps: [{ x: 1, y: 1, id: 'L', lit: true, bright }] };
    Lighting.collectLamps(s, 0, 0, 1000);
    return s;
  };
  const dim = sc(0.5), base = sc(1), peak = sc(1.5);
  assert.eq(dim._lights[0].g, 0.5, 'a dim lamp is half its row');
  assert.eq(peak._lights[0].g, 1.5, 'a flared one half again');
  assert.eq(base._lights[0].g, undefined, 'base leaves the entry exactly as before');
  assert.eq(peak._lights[0].a, undefined, 'never the animated alpha');
  const key = (s, now) => Lighting.frameKey(s, { x: 0, y: 0 }, 0, 0, Lighting.profile(s), 64, 300, 10, null, null, now);
  assert.truthy(key(dim, 0) !== key(peak, 0), 'a brightness step moves the key');
  assert.eq(key(peak, 0), key(peak, 5000), 'and the clock stays out of it — a still view does not repaint');
  // A step and a minute agree: the app list re-reads the fade each minute, and
  // what it hands over is already quantised.
  const b1 = S.lampBrightness(T0 - 5 * H, T0), b2 = S.lampBrightness(T0 - 5 * H, T0 + S.LAMP_REFRESH_MS);
  assert.eq(key(sc(b1), 0), key(sc(b2), 0), 'a refresh within one step paints nothing new');
  const start = LIGHTING_SRC.indexOf('  function lightStamp(');
  const end = LIGHTING_SRC.indexOf('  function cacheableWorldLight(', start);
  const helpers = new Function('KINDS', 'ensureKindCookie', 'flickerAlpha', 'lightCentrePx', 'clamp01',
    LIGHTING_SRC.slice(start, end) + '; return { lightStamp, paintLight };')(
    { lamp: { flicker: 0 } }, () => ({ canvas: {}, R: 8 }), () => 1,
    () => ({ x: 40, y: 50 }), v => Math.max(0, Math.min(1, v)));
  const stamped = [];
  const ctx = { drawImage(...args) { stamped.push({ alpha: this.globalAlpha, args }); } };
  const light = { kind: 'lamp', dx: 0, dy: 0, g: 1.5 };
  const stamp = helpers.lightStamp({}, light, null, 0, 0, 3, 4);
  assert.eq(stamp.gain, 1.5, 'shared stamp carries steady gain to both renderers');
  helpers.paintLight(ctx, {}, light, null, 0, 0, 3, 4);
  assert.eq(stamped.length, 2, 'Canvas lighter composition stamps gains above one in passes');
  assert.eq(stamped[0].alpha, 1);
  assert.eq(stamped[1].alpha, 0.5);
  assert.eq(stamped[0].args[1], 29, 'stamp position retains its lightmap-local centre');
  assert.eq(stamped[0].args[2], 38);
});

// ── The app.js visit pass, RUN ────────────────────────────────────────────
const SW = __trailCounter;
const LP = __streetLampPasses;
const N = 51, CELL_M = 7, TILE_EDGE_M = N * CELL_M, EXTENT = 4096;
const M_PER_PX = CELL_M * N / WorldGen.TILE_PX;
const way = (cls) => ({ id: 9, type: 2, tags: { class: cls },
  geom: [[{ x: 0, y: EXTENT / 2 }, { x: EXTENT, y: EXTENT / 2 }]] });
const mkEntry = (cls) => ({ cellsPerEdge: N, tileEdgeM: TILE_EDGE_M,
  layers: [{ name: 'transportation', extent: EXTENT, features: [way(cls)] }] });
const scene = (over) => Object.assign({
  depth: 0, save: { energy: 10, reachUpgrades: 0, trail: { greeted: true }, inv: [{ id: 'engineer_ring', count: 1 }] }, cellM: CELL_M, cellsPerTile: N, mPerPx: M_PER_PX,
  originPx: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 }, feetOffsetM: 0,
  playerM: { x: 0, y: 0 }, peekM: { x: 0, y: 0 }, gpsM: { x: 0, y: 0 },
  toasts: [], _toast(text, opts) { this.toasts.push({ text, opts }); },
  pops: [], _popCellNumber(text, color, ix, iy) { this.pops.push({ text, ix, iy }); },
  _drainTrailPrizes() {}, showMessageModal(o) { if (o.onDismiss) o.onDismiss(); },
  _burstAtWorld() { return 1; },
  ...SW,
  _streetLampsForTile: LP._streetLampsForTile,
}, over || {});
const withTile = (entry, fn) => {
  const key = WorldGen.tileKey(0, 0);
  const had = WorldGen.tileCache.get(key);
  WorldGen.tileCache.set(key, entry);
  const realNow = Date.now;
  let t = T0;
  Date.now = () => t;
  try { return fn({ at: (ms) => { t = T0 + ms; }, key }); }
  finally {
    Date.now = realNow;
    if (had === undefined) WorldGen.tileCache.delete(key); else WorldGen.tileCache.set(key, had);
  }
};
// Stand the feet on lamp L (its verge point), and move them well away.
const standAt = (s, L) => { s.playerM = { x: L.x, y: L.y }; };
const walkAway = (s) => { s.playerM = { x: 5, y: 5 }; };

test('living lamps: a WALKING PATH is pre-repaired and its lamps light as the feet pass, no ring', () => {
  const entry = mkEntry('footway');
  withTile(entry, (clock) => {
    const s = scene({ save: { energy: 10, reachUpgrades: 0, trail: { greeted: true } } });
    const lamps = s._streetLampsForTile(0, 0, entry);
    assert.gt(lamps.length, 0, 'the path stands lamps');
    const L = lamps.find(l => l.s > 100 && l.s < 200);
    assert.truthy(L.path, 'a path lamp');
    // Mended from the start: a tap finds nothing to repair, and the save holds no row.
    const hit = s._roadSectionAt(L.x, TILE_EDGE_M / 2);
    assert.eq(hit.todo.length, 0, 'nothing to repair on a path');
    assert.truthy(Streets.covers(Streets.restoredList(s.save, L.tileKey, L.lineKey, L.path), L.s));
    assert.falsy(s.save.streets, 'pre-repaired is not a save delta');
    // Walking up lights it, without the Engineer's Ring, and pays its visit credit.
    walkAway(s); s._visitStreetLamps(T0);
    standAt(s, L);
    assert.gt(s._visitStreetLamps(T0), 0, 'the first visit pays');
    assert.eq(Streets.lampVisitAt(s.save, L.id), T0, 'lit by walking past');
    // The frame list reads the same pre-repaired answer for a path lamp.
    const updateSrc = SCENE_SRC.slice(SCENE_SRC.indexOf('  _updateStreetLamps() {'), SCENE_SRC.indexOf('  // THE RIPEN PASS.'));
    assert.truthy(/Streets\.restoredList\(this\.save, L\.tileKey, L\.lineKey, L\.path\)/.test(updateSrc), 'a path lamp counts as restored');
  });
  // A street still waits for a tap (or the ring).
  const road = mkEntry('minor');
  withTile(road, () => {
    const s = scene({ save: { energy: 10, reachUpgrades: 0, trail: { greeted: true } } });
    const L = s._streetLampsForTile(0, 0, road).find(l => l.s > 100 && l.s < 200);
    assert.gt(s._roadSectionAt(L.x, TILE_EDGE_M / 2).todo.length, 0, 'a road is dilapidated');
  });
});

// Regression: a fresh save walking a lit footway banked metres, and banked
// metres are Trail.repairEnabled's opt-in, so the "Fix it?" question was
// skipped. The lamp still lights; the walk banks nothing until opted in.
test('living lamps: before the repair opt-in a path lamp lights but banks nothing', () => {
  const entry = mkEntry('footway');
  withTile(entry, () => {
    const s = scene({ save: { energy: 10, reachUpgrades: 0, trail: {} } });
    assert.falsy(Trail.repairEnabled(s.save), 'a fresh save has not opted in');
    const L = s._streetLampsForTile(0, 0, entry).find(l => l.s > 100 && l.s < 200);
    walkAway(s); s._visitStreetLamps(T0);
    standAt(s, L);
    assert.eq(s._visitStreetLamps(T0), 0, 'no metres before the opt-in');
    assert.eq(Streets.lampVisitAt(s.save, L.id), T0, 'the lamp is still lit by walking past');
    assert.falsy(Trail.repairEnabled(s.save), 'walking by is never the opt-in');
  });
});

test("living lamps: without the Engineer's Ring walking past relights nothing; a tap does", () => {
  const entry = mkEntry('minor');
  withTile(entry, (clock) => {
    const flashes = [];
    const s = scene({ save: { energy: 10, reachUpgrades: 0, trail: { greeted: true } }, flash(t) { flashes.push(t); } });
    const lamps = s._streetLampsForTile(0, 0, entry);
    const L = lamps.find(l => l.s > 100 && l.s < 200);
    standAt(s, L);
    const hit = s._roadSectionAt(L.x, TILE_EDGE_M / 2);
    assert.gt(hit.lamps, 0, 'the section has lamps');
    // The tap mends the section and lights its lamps for nothing extra.
    s._runRepairAnimation = (kind, duration, draw, done) => done();
    assert.truthy(s._tapRoadSection(hit));
    const repaired = s.save.trail.metres;
    assert.eq(Streets.lampVisitAt(s.save, L.id), T0, 'the repair lit its lamp');
    // Walking past, a day later, relights nothing without the ring…
    clock.at(24 * H); walkAway(s); s._visitStreetLamps(T0 + 24 * H);
    standAt(s, L);
    assert.eq(s._visitStreetLamps(T0 + 24 * H), 0, 'no walk-by relight without the ring');
    assert.eq(Streets.lampVisitAt(s.save, L.id), T0);
    // …but a tap on the mended section relights every lamp on it, for credit.
    const relight = s._roadSectionAt(L.x, TILE_EDGE_M / 2);
    assert.eq(relight.todo.length, 0, 'already mended');
    assert.truthy(s._tapRoadSection(relight));
    const want = hit.lamps * L.creditM * Streets.LAMP_CREDIT_SHARE;
    assert.inRange(s.save.trail.metres - repaired, want - 1e-6, want + 1e-6, 'each lamp pays its full fade credit');
    assert.eq(Streets.lampVisitAt(s.save, L.id), T0 + 24 * H, 'relit');
    // Tapped again at once: lit, nothing more to pay.
    const before = s.save.trail.metres;
    assert.truthy(s._tapRoadSection(s._roadSectionAt(L.x, TILE_EDGE_M / 2)));
    assert.eq(s.save.trail.metres, before, 'a lamp relit a moment ago pays nothing');
    assert.eq(flashes.pop(), TAP_RELIGHT_FRESH_LINE);
  });
});

test('living lamps: a visit to a lit lamp pays its credit onto the ladder, popped on its cell', () => {
  const entry = mkEntry('minor');
  withTile(entry, (clock) => {
    const s = scene();
    const lamps = s._streetLampsForTile(0, 0, entry);
    const L = lamps[1];
    assert.eq(lamps.length, 11, 'a 357 m way lays eleven lamps');
    assert.eq(L.spacingM, 357 / 11, 'eleven lamps spread evenly');
    assert.eq(L.creditM, L.spacingM, 'a street lamp is worth its own gap');
    standAt(s, L);
    assert.eq(s._visitStreetLamps(T0), 0, 'a DARK lamp (not restored) is nobody\'s lamp yet');
    Streets.restore(s.save, clock.key, L.lineKey, [[L.s - 5, L.s + 5]]);
    s._lampVisitKey = null;                       // the epoch moved; so does the key
    const paid = s._visitStreetLamps(T0);
    const full = L.creditM * Streets.LAMP_CREDIT_SHARE;
    assert.inRange(paid, full - 1e-6, full + 1e-6, 'never visited: the credit share of the spacing');
    assert.inRange(s.save.trail.metres, paid - 1e-6, paid + 1e-6, 'banked on the one ladder');
    assert.eq(s.pops.length, 1, 'one quiet pop');
    assert.eq(s.pops[0].text, `+${Math.round(paid)}m`, 'a +Nm');
    assert.truthy(s.pops[0].text.length <= MAP_MSG_MAX, 'inside the map budget');
    const c = worldMetersToAbsCell(s, L.x, L.y);
    assert.eq(`${s.pops[0].ix},${s.pops[0].iy}`, `${c.cellIX},${c.cellIY}`, 'on the lamp\'s own cell');
    assert.eq(s.save.lampVisits[L.id], T0, 'the visit is stamped');
    // Standing there: nothing more.
    s._lampVisitKey = null;
    assert.eq(s._visitStreetLamps(T0 + 60000), 0, 'standing by it pays nothing (edge-triggered)');
    // An hour away, back again: 1/24 of it.
    walkAway(s); s._visitStreetLamps(T0 + H);
    standAt(s, L);
    const again = s._visitStreetLamps(T0 + H);
    assert.inRange(again, full / 24 - 1e-6, full / 24 + 1e-6, 'an hour on: 1/24 of it');
    // Just visited: zero.
    walkAway(s); s._visitStreetLamps(T0 + H);
    standAt(s, L);
    assert.eq(s._visitStreetLamps(T0 + H), 0, 'straight back: zero');
  });
});

test('living lamps: no credit, no flare, while the passenger gate holds', () => {
  const entry = mkEntry('minor');
  withTile(entry, (clock) => {
    const s = scene({ isTooFast: () => true });
    const L = s._streetLampsForTile(0, 0, entry)[1];
    Streets.restore(s.save, clock.key, L.lineKey, [[L.s - 5, L.s + 5]]);
    standAt(s, L);
    assert.eq(s._visitStreetLamps(T0), 0, 'a passenger is paid nothing');
    assert.falsy(s.save.lampVisits && s.save.lampVisits[L.id], 'and the lamp is not flared');
    assert.falsy(s.save.trail && s.save.trail.metres, 'the ladder is untouched');
    s.isTooFast = () => false;
    assert.gt(s._visitStreetLamps(T0), 0, 'on foot again, the same lamp pays');
  });
});

test('living lamps: a lamp lit BY the restore starts bright and pays nothing', () => {
  const entry = mkEntry('minor');
  withTile(entry, (clock) => {
    const s = scene();
    const L = s._streetLampsForTile(0, 0, entry)[1];
    s.playerM = { x: L.x, y: TILE_EDGE_M / 2 };   // on the way, the lamp in reach
    clock.at(0); s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    assert.truthy(Streets.covers(Streets.restoredList(s.save, clock.key, L.lineKey), L.s), 'the sweep lit it');
    assert.eq(s.save.lampVisits[L.id], T0 + PATH_STONE_DWELL_MS, 'stamped as visited by the restore');
    const before = s.save.trail.metres;
    assert.eq(s._visitStreetLamps(T0 + PATH_STONE_DWELL_MS), 0, 'no second payment for the first walk');
    assert.eq(s.save.trail.metres, before);
    assert.eq(Streets.lampBrightness(s.save.lampVisits[L.id], T0 + PATH_STONE_DWELL_MS), 1.5, 'and it burns at the peak');
  });
});

test('living lamps: the frame list carries each lamp\'s brightness', () => {
  const entry = mkEntry('footway');
  withTile(entry, (clock) => {
    const lamps = LP._streetLampsForTile.call({}, 0, 0, entry);
    assert.truthy(lamps.every((L) => L.path), 'a footway\'s lamps are path lamps');
    assert.eq(lamps.length, Math.round(TILE_EDGE_M / Streets.LAMP_PATH_SPACING_M), 'at the path spacing');
    assert.inRange(lamps[0].creditM, 2 * lamps[0].spacingM - 1e-9, 2 * lamps[0].spacingM + 1e-9, 'each worth the street gap');
  });
  const updateSrc = SCENE_SRC.slice(SCENE_SRC.indexOf('  _updateStreetLamps() {'), SCENE_SRC.indexOf('  // THE RIPEN PASS.'));
  assert.truthy(/bright: lit \? Streets\.lampBrightness\(lastVisit, now\) : 0/.test(updateSrc),
    'the one list carries `bright`, read by collectLamps');
});

test('living lamps: ordinary walking-path lamps do not change habitat populations', () => {
  const grid = new Uint8Array(N * N).fill(WorldGen.T.GRASS);
  const generate = entry => WorldGen.runSteps(HabitatSpawns.populationSteps(
    { tileEdgeM: TILE_EDGE_M, cellM: CELL_M }, { ...entry, grid, cellsPerEdge: N, tileEdgeM: TILE_EDGE_M }, 0, 0,
    { spawnOpts: { occupied: new Set(), spawnWhy: new Uint16Array(N * N) } }
  )).map(c => `${c.id}:${c.kind}@${c.x},${c.y}`).join('|');
  assert.eq(generate(mkEntry('footway')), generate(mkEntry('minor')));
});
})();

test('living lamps: story hints at fading while rates remain in their owners', () => {
  assert.truthy(PLAY_TIPS.some(t => /lamp/i.test(t) && /fade|dim/i.test(t)), 'the fading light is discoverable');
  assert.eq(Streets.LAMP_FADE_MS, 24 * 3600 * 1000);
  assert.eq(Streets.LAMP_PATH_SPACING_DIV, 2);
  assert.eq(Streets.lampCreditM(Streets.LAMP_PATH_SPACING_M, true), Streets.LAMP_SPACING_M);
  assert.eq(Streets.LAMP_CREDIT_SHARE, 0.75);
});
