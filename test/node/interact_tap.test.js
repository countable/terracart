// Headless tests for interact.js — TAP_HANDLERS structure, ordering invariants,
// and where feasible: handler behaviour driven via stub ctx.
//
// Patch-history motivation:
//   ffe7f25  slime taps fall through (creature handler gap)
//   82004e8  taps die after opening a produce stand (object handler dedupe bug)
//   fishing-vs-can-refill ordering  (interaction-sweep-2026-05-27.md §Bug)

// ─── 1. Structural invariants ────────────────────────────────────────────────

test('TAP_HANDLERS: every entry has a string name and function try', () => {
  for (const h of TAP_HANDLERS) {
    assert.truthy(typeof h.name === 'string' && h.name.length > 0,
      `handler name must be a non-empty string, got: ${JSON.stringify(h.name)}`);
    assert.truthy(typeof h.try === 'function',
      `handler "${h.name}".try must be a function`);
  }
});

test('TAP_HANDLERS: no duplicate handler names', () => {
  const seen = new Set();
  for (const h of TAP_HANDLERS) {
    assert.falsy(seen.has(h.name), `duplicate handler name: "${h.name}"`);
    seen.add(h.name);
  }
});

// ─── 2. Ordering invariants ──────────────────────────────────────────────────

// Extract the name array once for all position tests.
// Current pinned order (as of 2026-06-06):
const HANDLER_NAMES = TAP_HANDLERS.map(h => h.name);

test('road repair: bare surface roads ask only before opt-in, after object taps', () => {
  const handler = TAP_HANDLERS.find(h => h.name === 'road-repair');
  assert.truthy(HANDLER_NAMES.indexOf('road-repair') > HANDLER_NAMES.indexOf('object'));
  assert.truthy(HANDLER_NAMES.indexOf('road-repair') > HANDLER_NAMES.indexOf('cell-resolve'));
  assert.truthy(HANDLER_NAMES.indexOf('road-repair') < HANDLER_NAMES.indexOf('flavor'));
  let asked = 0, flashed = 0;
  const noHammerScene = { depth: 0, save: {}, flash() { flashed++; }, _offerRoadRepair() { asked++; return true; } };
  assert.truthy(handler.try({ scene: noHammerScene, cell: { type: TERRAIN.ROAD } }));
  assert.eq(flashed, 1, 'road tap without hammer flashes refusal');
  assert.eq(asked, 0, 'road opt-in waits for hammer');
  const scene = { depth: 0, save: { relics: { hammer: { tier: 1 } } }, _offerRoadRepair() { asked++; return true; } };
  for (const cell of [{ type: TERRAIN.ROAD }, { type: TERRAIN.ROAD_MD }, { type: TERRAIN.ROAD_LG },
    { type: TERRAIN.PATH }, { type: TERRAIN.GRASS, underRoad: true }]) {
    assert.truthy(handler.try({ scene, cell }));
  }
  assert.eq(asked, 5);
  assert.falsy(handler.try({ scene, cell: { type: TERRAIN.GRASS } }));
  scene.depth = 1; assert.falsy(handler.try({ scene, cell: { type: TERRAIN.ROAD } }));
  scene.depth = 0; scene.save.trail = { greeted: true };
  assert.falsy(handler.try({ scene, cell: { type: TERRAIN.ROAD } }));
  assert.eq(asked, 5, 'ordinary terrain, underground and opted-in roads keep their own actions');
});

test('TAP_HANDLERS: work-progress is the FIRST handler (priority guard)', () => {
  assert.eq(HANDLER_NAMES[0], 'work-progress',
    'work-progress must be index 0 so an in-progress wheel eats every tap first');
});

test('TAP_HANDLERS: grass cover precedes concealed rewards after the work guard', () => {
  assert.eq(HANDLER_NAMES[1], 'grass-cover');
  assert.eq(HANDLER_NAMES[2], 'concealed');
  assert.eq(HANDLER_NAMES[3], 'treasure');
});

test('TAP_HANDLERS: creature precedes wildplant (animals eat taps near plants)', () => {
  const iCreature   = HANDLER_NAMES.indexOf('creature');
  const iWildplant  = HANDLER_NAMES.indexOf('wildplant');
  assert.truthy(iCreature < iWildplant,
    'creature must precede wildplant — a tap near a chicken beats the plant tap');
});

test('TAP_HANDLERS: wildplant precedes object', () => {
  const iWp  = HANDLER_NAMES.indexOf('wildplant');
  const iObj = HANDLER_NAMES.indexOf('object');
  assert.truthy(iWp < iObj, 'wildplant before object');
});

test('TAP_HANDLERS: staircase precedes object (stair takes priority)', () => {
  const iStair = HANDLER_NAMES.indexOf('staircase');
  const iObj   = HANDLER_NAMES.indexOf('object');
  assert.truthy(iStair < iObj,
    'staircase must precede object so a cave entrance tap is not swallowed by the generic object handler');
});

test('TAP_HANDLERS: cell-resolve precedes planted / fishing / till', () => {
  const iCR = HANDLER_NAMES.indexOf('cell-resolve');
  for (const name of ['planted', 'fishing', 'till', 'plant', 'flavor']) {
    const i = HANDLER_NAMES.indexOf(name);
    if (i === -1) continue; // tolerate future removals
    assert.truthy(iCR < i,
      `cell-resolve must precede "${name}" (cell info must be resolved first)`);
  }
});

test('TAP_HANDLERS: release precedes plant / till (must place animals before tilling)', () => {
  const iRelease = HANDLER_NAMES.indexOf('release');
  const iPlant   = HANDLER_NAMES.indexOf('plant');
  const iTill    = HANDLER_NAMES.indexOf('till');
  assert.truthy(iRelease < iPlant, 'release before plant');
  assert.truthy(iRelease < iTill,  'release before till');
});

test('TAP_HANDLERS: pickup-scarecrow precedes place-scarecrow (pick up before placing)', () => {
  const iPick  = HANDLER_NAMES.indexOf('pickup-scarecrow');
  const iPlace = HANDLER_NAMES.indexOf('place-scarecrow');
  assert.truthy(iPick < iPlace, 'pickup before place for scarecrow');
});

test('TAP_HANDLERS: extinguish-fire precedes light-fire (extinguish wins the tap)', () => {
  const iExt = HANDLER_NAMES.indexOf('extinguish-fire');
  const iLit = HANDLER_NAMES.indexOf('light-fire');
  assert.truthy(iExt < iLit, 'extinguish before light-fire');
});

test('TAP_HANDLERS: disarm-trap runs right after cell-resolve, before till/plant/flavor', () => {
  const iCR = HANDLER_NAMES.indexOf('cell-resolve');
  const iDT = HANDLER_NAMES.indexOf('disarm-trap');
  assert.truthy(iCR >= 0 && iDT === iCR + 1,
    'disarm-trap needs ctx.cell from cell-resolve, and must run before the other cell handlers so a kit-selected tap on a trap cell is never swallowed by till/plant/flavor');
  for (const name of ['till', 'plant', 'flavor', 'planted']) {
    assert.truthy(iDT < HANDLER_NAMES.indexOf(name), `disarm-trap before "${name}"`);
  }
});

test('disarm-trap: disarms the trap on the tapped cell, and usually keeps the kit', () => {
  const src = INTERACT_SRC.slice(INTERACT_SRC.indexOf("{ name: 'disarm-trap'"),
    INTERACT_SRC.indexOf("{ name: 'building-zone'"));
  assert.truthy(/sel\.id === 'trap_disarm_kit'/.test(src), 'gated on the kit being selected');
  assert.truthy(/Traps\.trapAt\(entry, cell\.ix, cell\.iy\)/.test(src),
    'looks the trap up on the TAPPED cell, not the player\'s');
  // disarmTrap / isTrapDisarmed: a generated trap's state is its id on the
  // save, a goblin's LAID snare's is on its record (traps.js) — one kit, both.
  assert.truthy(/Traps\.disarmTrap\(save, trap\)/.test(src), 'records the disarm');
  // The kit survives TRAP_KIT_KEEP_CHANCE of the time: the roll is that
  // constant, and a kit is spent only when the roll misses — never always.
  assert.eq(TRAP_KIT_KEEP_CHANCE, 0.8, 'an 80% chance the kit is kept');
  assert.includes(src, "finishTrapKit(ctx, 'Trap disarmed')", 'uses the same successful-work retain roll as obstacles');
  const finish = INTERACT_SRC.slice(INTERACT_SRC.indexOf('function finishTrapKit'), INTERACT_SRC.indexOf('function consumeSelected'));
  assert.truthy(/Math\.random\(\) < TRAP_KIT_KEEP_CHANCE/.test(finish));
  assert.truthy(/if \(!kept\) consumeSelected\(save\)/.test(finish));
  assert.falsy(/%/.test(ITEM_EFFECTS.trap_disarm_kit), 'the story leaves the chance for discovery');
  assert.truthy(/if \(!trap \|\| Traps\.isTrapDisarmed\(save, trap\)\) return false;/.test(src),
    'a cell with no trap (or an already-disarmed one) falls through instead of eating the tap');
});

// The ordering bug that interaction-sweep-2026-05-27.md documented — can-refill
// sat before fishing and silently ate every water tap from a can owner, with an
// in-handler rod guard as the workaround — is GONE, because the handler is. The
// can's charge bank fed its +2 produce-quality bonus, quality moved to the hoe
// (Crops.bedQuality), and the bank retired with it. A water tap is a cast now,
// with nothing ahead of fishing to swallow it.
test('TAP_HANDLERS: nothing refills a can ahead of fishing any more', () => {
  assert.eq(HANDLER_NAMES.indexOf('can-refill'), -1,
    'the can-refill handler is gone — its charge bank fed a bonus the hoe owns now');
});

test('TAP_HANDLERS: fishing precedes flavor (water tap must not become a label)', () => {
  const iFish   = HANDLER_NAMES.indexOf('fishing');
  const iFlavor = HANDLER_NAMES.indexOf('flavor');
  assert.truthy(iFish < iFlavor, 'fishing before flavor');
});

test('TAP_HANDLERS: flavor precedes plant and till (non-tillable label fires before farming)', () => {
  const iFlavor = HANDLER_NAMES.indexOf('flavor');
  const iPlant  = HANDLER_NAMES.indexOf('plant');
  const iTill   = HANDLER_NAMES.indexOf('till');
  assert.truthy(iFlavor < iPlant, 'flavor before plant');
  assert.truthy(iFlavor < iTill,  'flavor before till');
});

// ─── 2b. Flavor labels for non-tillable terrain ──────────────────────────────
// Regression: a tap on a COMMERCIAL (retail plaza) cell flashed a lone '·'.
// The flavor handler only named water / buildings / the road tiers, so every
// other non-tillable code — commercial, industrial, bare rock, pier, cave
// floor — fell through to the placeholder dot.

test('TERRAIN_FLAVOR: every non-tillable terrain code has a real label', () => {
  for (const code of NON_TILLABLE_CODES) {
    const label = TERRAIN_FLAVOR[code];
    assert.truthy(typeof label === 'string' && label.length > 0,
      `terrain code ${code} is non-tillable but has no TERRAIN_FLAVOR label`);
    assert.falsy(label === '\u00b7',
      `terrain code ${code} still shows the placeholder dot instead of a name`);
  }
});

// The labels used to be bare municipal nouns — 'plaza', 'industrial yard',
// 'highway' — in a game that rusticifies every other proper noun on the map.
// These pin the rules the rewrite put in their place rather than fourteen literal strings, so the
// copy can be reworded without a test edit but cannot slide back into a
// register that reads like a debug label.

test('TERRAIN_FLAVOR: every label is a written line, not a database noun', () => {
  for (const code of NON_TILLABLE_CODES) {
    const label = TERRAIN_FLAVOR[code];
    assert.truthy(/^[A-Z]/.test(label), `terrain ${code} starts as a sentence: ${label}`);
    assert.truthy(/[.!]$/.test(label), `terrain ${code} is punctuated: ${label}`);
    assert.falsy(/[_:]/.test(label), `terrain ${code} carries no id or debug colon: ${label}`);
    assert.gt(label.length, 12, `terrain ${code} says more than a noun: ${label}`);
    assert.lt(label.length, 60, `terrain ${code} still fits a flash: ${label}`);
  }
});

test('TERRAIN_FLAVOR: labels describe the ground, never a refused till', () => {
  // Only a selected seed tills, so a label that reads as the hoe refusing
  // the cell teaches a mechanic that does not exist.
  for (const label of NON_TILLABLE_CODES.map(c => TERRAIN_FLAVOR[c])) {
    assert.falsy(/till|hoe|earth to turn/i.test(label), `label implies tapping tills: ${label}`);
  }
  assert.truthy(/root/i.test(TERRAIN_FLAVOR[TERRAIN.ROCK]), 'bare rock says nothing grows');
  // The one untillable cell that IS workable says so, and names the tool.
  assert.truthy(/pick/i.test(TERRAIN_FLAVOR[TERRAIN.CAVE_WALL]),
    'a cave wall points at the pick that opens it');
  // Every building code reads as someone else's property, not as 'building'.
  for (const code of [TERRAIN.BUILDING, TERRAIN.BUILDING_MED, TERRAIN.BUILDING_LARGE]) {
    assert.truthy(/floor/i.test(TERRAIN_FLAVOR[code]), `building ${code} reads as a floor`);
  }
});

test('flavor handler: flashes the terrain label, not a dot', () => {
  const flavor = TAP_HANDLERS.find(h => h.name === 'flavor');
  const seen = [];
  const scene = makeScene({ flash: (msg) => seen.push(msg) });
  for (const code of NON_TILLABLE_CODES) {
    seen.length = 0;
    const ctx = makeCtx(scene, {});
    ctx.cell = { type: code };
    assert.truthy(flavor.try(ctx), `flavor consumes the tap on terrain ${code}`);
    assert.eq(seen.length, 1, `one flash for terrain ${code}`);
    assert.eq(seen[0], TERRAIN_FLAVOR[code], `label for terrain ${code}`);
  }
});

// ── Road-band cells are not tillable ────────────────────────────────────────
// The terrain grid under-reports roads (QC rules: a way rasterizes ONE cell
// wide however wide its drawn band is), so a cell can read "grass" while the
// screen shows asphalt. cellAt (app.js) now carries a roadMask-derived
// `underRoad` flag and the tillable gate is isTillableCell, not the type-only
// isTillable. Since `flavor` is pinned BEFORE `till` (ordering test above),
// flavor consuming the tap on an underRoad cell is what proves the hoe can
// never reach it.

test('flavor handler: a grass cell under a road band is NOT tillable — tap reads as road', () => {
  const flavor = TAP_HANDLERS.find(h => h.name === 'flavor');
  const seen = [];
  const scene = makeScene({ flash: (msg) => seen.push(msg) });
  const ctx = makeCtx(scene, {});
  ctx.cell = { type: TERRAIN.GRASS, underRoad: true };
  assert.truthy(flavor.try(ctx), 'flavor consumes the tap — till never runs');
  assert.eq(seen[0], TERRAIN_FLAVOR[TERRAIN.ROAD],
    'the label matches what the player sees (the drawn road), not the grid grass');
});

test('flavor handler: the same grass cell without the road band still tills', () => {
  const flavor = TAP_HANDLERS.find(h => h.name === 'flavor');
  const scene = makeScene();
  const ctx = makeCtx(scene, {});
  ctx.cell = { type: TERRAIN.GRASS, underRoad: false };
  assert.falsy(flavor.try(ctx), 'flavor passes — the tap falls through to till');
  // And a cellAt-shaped stub with no underRoad field at all (older tests,
  // sandbox scenes) behaves identically to the old type-only check.
  ctx.cell = { type: TERRAIN.GRASS };
  assert.falsy(flavor.try(ctx), 'missing underRoad field = tillable as before');
});

test('flavor handler: boundary lamps leave neighbouring grass tillable', () => {
  const flavor = TAP_HANDLERS.find(h => h.name === 'flavor');
  const scene = makeScene({});
  const ctx = makeCtx(scene, {});
  // Ignore an old cached flag as well: lamps no longer own a cell.
  ctx.cell = { type: TERRAIN.GRASS, underRoad: false, underLamp: true };
  assert.falsy(flavor.try(ctx), 'tapping grass still falls through to tilling');
  assert.truthy(isTillableCell(ctx.cell));
});

// Ground inside a Nexus names its zone variant: non-tillable ground through
// `flavor`, bare tillable ground through the terminal `zone-name` handler.
function withZoneTile(fn) {
  const prior = [...WorldGen.tileCache.entries()], N = 8, i = 3 * N + 2;
  const coverage = new Uint8Array(N * N); coverage[i] = 1;
  const entry = { cellsPerEdge: N, grid: new Uint8Array(N * N),
    zone: { coverage, anchors: [{ kind: 'grove', variant: 'meadow', key: 'tap-zone' }] } };
  WorldGen.tileCache.clear();
  WorldGen.tileCache.set(WorldGen.tileKey(0, 0), entry);
  try { fn(entry, i, ZoneVariants.byId('meadow').name); }
  finally { WorldGen.tileCache.clear(); for (const [k, v] of prior) WorldGen.tileCache.set(k, v); }
}
test('zone tap: ground inside a Nexus names its zone variant', () => withZoneTile((entry, i, name) => {
  const seen = [], scene = makeScene({ flash: (msg) => seen.push(msg) });
  const cell = (type) => ({ type, tx: 0, ty: 0, ix: 2, iy: 3 });
  const ctx = makeCtx(scene, {}); ctx.cell = cell(TERRAIN.ROCK);
  assert.truthy(TAP_HANDLERS.find(h => h.name === 'flavor').try(ctx));
  assert.eq(seen.pop(), name, 'non-tillable ground names the zone, not the terrain');
  ctx.cell = cell(TERRAIN.GRASS);
  assert.falsy(TAP_HANDLERS.find(h => h.name === 'flavor').try(ctx), 'tillable ground still reaches till');
  const zoneName = TAP_HANDLERS.find(h => h.name === 'zone-name');
  assert.truthy(zoneName.try(ctx));
  assert.eq(seen.pop(), name, 'bare tillable ground names the zone');
  entry.homeVariant = new Uint8Array(64); entry.homeVariant[i] = 1;
  assert.falsy(zoneName.try(ctx), 'Home owns its cell');
  delete entry.homeVariant;
  ctx.cell = { ...cell(TERRAIN.GRASS), ix: 3 };
  assert.falsy(zoneName.try(ctx), 'outside the coverage there is no zone');
  ctx.cell = cell(TERRAIN.ROCK);
  scene.depth = 1;
  TAP_HANDLERS.find(h => h.name === 'flavor').try(ctx);
  assert.eq(seen.pop(), TERRAIN_FLAVOR[TERRAIN.ROCK], 'underground keeps the terrain line');
}));

test('pet placement: animal inventory stacks have no release tap handler', () => {
  assert.falsy(TAP_HANDLERS.some(h => h.name === 'release'));
});

test('TAP_HANDLERS: plant precedes till (a tilled cell is planted, not re-tilled)', () => {
  const iPlant = HANDLER_NAMES.indexOf('plant');
  const iTill  = HANDLER_NAMES.indexOf('till');
  assert.truthy(iPlant < iTill, 'plant before till');
});

test('TAP_HANDLERS: till is the last or near-last handler', () => {
  const iTill = HANDLER_NAMES.indexOf('till');
  // till should be within the last 3 handlers (currently it IS the last one)
  assert.truthy(iTill >= HANDLER_NAMES.length - 3,
    'till must be a terminal handler — only fires when nothing else matched the cell');
});

function tillAttemptWithObject(object, progress = {}) {
  const priorEntries = [...WorldGen.tileCache.entries()];
  WorldGen.tileCache.clear();
  WorldGen.tileCache.set('till-test', { objects: [object], wildplants: [] });
  try {
    let workStarted = 0;
    const flashes = [];
    const save = {
      planted: [], picked: progress.picked || [], chopped: progress.chopped || [],
      opened: progress.opened || [], relics: {}, inv: [{ id: 'potato_seed', count: 1 }], selSlot: 0,
    };
    if (progress.takenToday) Macros.markToday(save, object.id);
    const scene = makeScene({
      cellM: 1,
      placedRockSet: new Set(),
      brokenRockSet: new Set(progress.broken || []),
      tilledSet: new Set(),
      startWorkProgress: () => { workStarted++; },
      flash: (line) => flashes.push(line),
    });
    const ctx = Object.assign(makeCtx(scene, save), {
      cell: { type: TERRAIN.GRASS }, cellKey: '0_0', cwmx: 0, cwmy: 0, seedAction: true,
    });
    TAP_HANDLERS.find(h => h.name === 'till').try(ctx);
    return { workStarted, flashes };
  } finally {
    WorldGen.tileCache.clear();
    for (const [key, entry] of priorEntries) WorldGen.tileCache.set(key, entry);
  }
}

test('till handler: every spent generated object leaves its cell tillable', () => {
  const cases = [
    [{ kind: 'mineralrock', id: 'spent-rock', x: 0, y: 0 }, { broken: ['spent-rock'] }],
    [{ kind: 'stronghold_wall', id: 'spent-wall', x: 0, y: 0 }, { broken: ['spent-wall'] }],
    [{ kind: 'groundstack', id: 'spent-stack', x: 0, y: 0 }, { picked: ['spent-stack'] }],
    [{ kind: 'tree', id: 'spent-tree', x: 0, y: 0 }, { chopped: ['spent-tree'] }],
    [{ kind: 'chest', id: 'spent-chest', x: 0, y: 0 }, { opened: ['spent-chest'] }],
  ];
  for (const [object, progress] of cases) {
    const result = tillAttemptWithObject(object, progress);
    assert.eq(result.workStarted, 1, `${object.kind} no longer occupies its cell after it is spent`);
    assert.eq(result.flashes.length, 0, `${object.kind} leaves no invisible blocker message`);
  }
});

test('till handler: every fresh generated object still blocks its cell', () => {
  for (const kind of ['mineralrock', 'stronghold_wall', 'groundstack', 'tree', 'chest']) {
    const result = tillAttemptWithObject({ kind, id: `fresh-${kind}`, x: 0, y: 0 });
    assert.eq(result.workStarted, 0, `${kind} blocks tilling while it still stands`);
    assert.eq(result.flashes.length, 1, `${kind} explains why the hoe was refused`);
  }
});

test('till handler: collected barrels free their cells while broken clay pots remain', () => {
  for (const barrelStyle of ['barrel', 'clay_pot']) {
    const barrel = { kind: 'chest', id: 'spent-barrel', barrel: true, barrelStyle, x: 0, y: 0 };
    const result = tillAttemptWithObject(barrel, { opened: [barrel.id] });
    assert.eq(result.workStarted, barrelStyle === 'barrel' ? 1 : 0);
    assert.eq(result.flashes.length, barrelStyle === 'barrel' ? 0 : 1);
  }
});

// ─── 3. work-progress handler behaviour ─────────────────────────────────────

test('work-progress: returns false when no work in progress', () => {
  const scene = makeScene();
  const save  = { inv: [], selSlot: 0 };
  const ctx   = Object.assign(makeCtx(scene, save), { wm: { x: 0, y: 0 }, pWorldX: 0, pWorldY: 0 });
  const h = TAP_HANDLERS.find(h => h.name === 'work-progress');
  // No _workProgress on scene → should return false (fall through)
  assert.eq(h.try(ctx), false, 'no work in progress → false');
});

test('work-progress: swallows tap within 150ms of wheel start (prevents self-cancel)', () => {
  const scene = makeScene();
  scene._workProgress = { startT: performance.now() };  // just started
  const save = { inv: [], selSlot: 0 };
  const ctx  = Object.assign(makeCtx(scene, save), { wm: { x: 0, y: 0 }, pWorldX: 0, pWorldY: 0 });
  const h = TAP_HANDLERS.find(h => h.name === 'work-progress');
  assert.eq(h.try(ctx), true, 'early tap returns true (swallowed) to prevent wheel self-cancel');
});

test('work-progress: aborts and returns true after 150ms', () => {
  let aborted = false;
  const scene = Object.assign(makeScene(), {
    abortWorkProgress: () => { aborted = true; },
  });
  scene._workProgress = { startT: performance.now() - 200 };  // old enough
  const save = { inv: [], selSlot: 0 };
  const ctx  = Object.assign(makeCtx(scene, save), { wm: { x: 0, y: 0 }, pWorldX: 0, pWorldY: 0 });
  const h = TAP_HANDLERS.find(h => h.name === 'work-progress');
  assert.eq(h.try(ctx), true, 'stale work-progress returns true (consumed)');
  assert.truthy(aborted, 'abortWorkProgress was called');
});

// (Section 4 — use-consumable handler behaviour — removed along with the
// handler itself: self-targeted consumables are used via the persistent Use
// button (syncConsumableButton in app.js), not by tapping your own feet.)

// ─── 5. consumeSelected helper ───────────────────────────────────────────────

test('consumeSelected: decrements stack count by 1', () => {
  const save = { inv: [{ id: 'flint_shard', count: 3 }], selSlot: 0 };
  consumeSelected(save);
  assert.eq(save.inv[0].count, 2, 'count decremented');
  assert.eq(save.inv.length, 1, 'stack still exists');
});

test('consumeSelected: splices out the stack when count reaches 0', () => {
  const save = { inv: [{ id: 'flint_shard', count: 1 }, { id: 'wood', count: 2 }], selSlot: 0 };
  consumeSelected(save);
  assert.eq(save.inv.length, 1, 'exhausted stack removed');
  assert.eq(save.inv[0].id, 'wood', 'remaining stack is wood');
});

test('consumeSelected: spending the last of a stack empties the hand', () => {
  // selSlot points at the last item; splicing it leaves NOTHING selected —
  // never the neighbouring stack the player didn't pick.
  const save = { inv: [{ id: 'wood', count: 2 }, { id: 'flint_shard', count: 1 }], selSlot: 1 };
  consumeSelected(save);
  assert.eq(save.inv.length, 1, 'coal stack removed');
  assert.eq(save.selSlot, -1, 'nothing in hand');
});

test('consumeSelected: the stack that slides into the emptied index is not auto-selected', () => {
  const save = { inv: [{ id: 'flint_shard', count: 1 }, { id: 'wood', count: 2 }], selSlot: 0 };
  consumeSelected(save);
  assert.eq(save.inv.length, 1, 'coal stack removed');
  assert.eq(save.inv[0].id, 'wood', 'wood now sits at index 0');
  assert.eq(save.selSlot, -1, 'but it is not in hand');
});

test('consumeSelected: no-op when selSlot points to an empty slot', () => {
  const save = { inv: [], selSlot: 0 };
  consumeSelected(save);   // must not throw
  assert.eq(save.inv.length, 0, 'inv unchanged');
});

test('consumeSelected: n=2 decrements by 2', () => {
  const save = { inv: [{ id: 'flint_shard', count: 5 }], selSlot: 0 };
  consumeSelected(save, 2);
  assert.eq(save.inv[0].count, 3, 'count decremented by 2');
});

// ─── 7. findClosestItem helper ───────────────────────────────────────────────

test('findClosestItem: returns null when layer is empty', () => {
  // Stub WorldGen.forEachItem to iterate nothing
  const orig = globalThis.WorldGen;
  try {
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { /* empty */ },
    });
    const result = findClosestItem('creatures', 0, 0, 5);
    assert.eq(result, null, 'no items → null');
  } finally {
    globalThis.WorldGen = orig;
  }
});

test('findClosestItem: finds the item within reach radius', () => {
  const orig = globalThis.WorldGen;
  try {
    const items = [{ x: 2, y: 0, kind: 'chicken', id: 'c1' }];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { for (const it of items) cb(it); },
    });
    const found = findClosestItem('creatures', 0, 0, 5);
    assert.truthy(found !== null, 'item within radius found');
    assert.eq(found.id, 'c1', 'correct item returned');
  } finally {
    globalThis.WorldGen = orig;
  }
});

test('findClosestItem: ignores items beyond reach radius', () => {
  const orig = globalThis.WorldGen;
  try {
    const items = [{ x: 10, y: 0, kind: 'chicken', id: 'c2' }];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { for (const it of items) cb(it); },
    });
    const found = findClosestItem('creatures', 0, 0, 5);
    assert.eq(found, null, 'item at 10m is outside 5m radius → null');
  } finally {
    globalThis.WorldGen = orig;
  }
});

test('findClosestItem: accept filter excludes rejected items', () => {
  const orig = globalThis.WorldGen;
  try {
    const items = [
      { x: 1, y: 0, kind: 'slime', id: 's1' },
      { x: 2, y: 0, kind: 'chicken', id: 'c3' },
    ];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { for (const it of items) cb(it); },
    });
    // Only accept chickens
    const found = findClosestItem('creatures', 0, 0, 5, (it) => it.kind === 'chicken');
    assert.truthy(found !== null, 'a valid item was found');
    assert.eq(found.id, 'c3', 'slime was filtered out, chicken returned');
  } finally {
    globalThis.WorldGen = orig;
  }
});

test('findClosestItem: returns the CLOSEST item when multiple are in reach', () => {
  const orig = globalThis.WorldGen;
  try {
    const items = [
      { x: 4, y: 0, kind: 'chicken', id: 'far' },
      { x: 1, y: 0, kind: 'chicken', id: 'near' },
    ];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { for (const it of items) cb(it); },
    });
    const found = findClosestItem('creatures', 0, 0, 5);
    assert.eq(found.id, 'near', 'nearest item wins');
  } finally {
    globalThis.WorldGen = orig;
  }
});

test('findClosestItem: function reach is evaluated per-item', () => {
  const orig = globalThis.WorldGen;
  try {
    const items = [
      { x: 3, y: 0, kind: 'cow',     id: 'cow1',  r: 5 },  // 3m from tap, r=5 → in reach
      { x: 3, y: 0, kind: 'chicken', id: 'chick1', r: 1 },  // 3m from tap, r=1 → out of reach
    ];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { for (const it of items) cb(it); },
    });
    // Reach is a per-item function using the item's own `r` field
    const found = findClosestItem('creatures', 0, 0, (item) => item.r);
    assert.truthy(found !== null, 'cow (large reach) was found');
    assert.eq(found.id, 'cow1', 'chicken was filtered out by its own reach');
  } finally {
    globalThis.WorldGen = orig;
  }
});

// ─── 8. tooFar helper ────────────────────────────────────────────────────────

test('tooFar: returns false (in reach) when cellInReach returns true for the foot', () => {
  const scene = makeScene();
  // Inject the cell-reach helpers that tooFar checks first
  const origCIR = globalThis.cellInReach;
  const origWMC = globalThis.worldMetersToAbsCell;
  try {
    globalThis.worldMetersToAbsCell = () => ({ cellIX: 0, cellIY: 0 });
    globalThis.cellInReach = () => true;  // player is always in reach
    const ctx = Object.assign(makeCtx(scene, {}), {
      wm: { x: 5, y: 5 }, sx: 0, sy: 0,
    });
    assert.eq(tooFar(ctx, 5, 5), false, 'in-reach cell → tooFar returns false');
  } finally {
    globalThis.cellInReach = origCIR;
    globalThis.worldMetersToAbsCell = origWMC;
  }
});

test('tooFar: returns true and flashes when cellInReach returns false', () => {
  let flashed = false;
  const scene = Object.assign(makeScene(), { flash: () => { flashed = true; } });
  const origCIR = globalThis.cellInReach;
  const origWMC = globalThis.worldMetersToAbsCell;
  try {
    globalThis.worldMetersToAbsCell = () => ({ cellIX: 99, cellIY: 99 });
    globalThis.cellInReach = () => false;
    const ctx = Object.assign(makeCtx(scene, {}), {
      wm: { x: 9999, y: 9999 }, sx: 0, sy: 0,
    });
    assert.eq(tooFar(ctx, 9999, 9999), true, 'out-of-reach cell → tooFar returns true');
    assert.truthy(flashed, '"Just out of reach" flash shown');
  } finally {
    globalThis.cellInReach = origCIR;
    globalThis.worldMetersToAbsCell = origWMC;
  }
});

// ─── 9. interactTap view-bounds guard ────────────────────────────────────────

test('interactTap: returns early without calling any handler when tap is outside the play area', () => {
  // We need worldMetersToAbsCell stub since interactTap calls it after the bounds check.
  // But the bounds check fires FIRST — so if we give a tap outside viewLeft/viewSize,
  // no handler should run.  Verify by confirming a handler array tap counter stays 0.
  let handlerCalls = 0;
  const origHandlers = TAP_HANDLERS.slice();  // snapshot
  // Temporarily mutate the first handler to count calls — restore after.
  const firstHandler = TAP_HANDLERS[0];
  const origTry = firstHandler.try;
  firstHandler.try = (ctx) => { handlerCalls++; return origTry(ctx); };
  try {
    const scene = Object.assign(makeScene(), {
      viewLeft: 0, viewTop: 0, viewSize: 500,
      // These would be called IF tap were inside bounds — keep stubs so we
      // don't crash if the guard somehow passes.
      screenToWorldMeters: () => ({ x: 0, y: 0 }),
      startWorldM: { x: 0, y: 0 }, playerM: { x: 0, y: 0 },
      feetOffsetM: 0,
    });
    const origWMC = globalThis.worldMetersToAbsCell;
    globalThis.worldMetersToAbsCell = () => ({ cellIX: 0, cellIY: 0 });
    try {
      // sx=9999 is outside viewLeft(0) + viewSize(500) = 500
      interactTap(scene, 9999, 250);
      assert.eq(handlerCalls, 0, 'no handler ran for out-of-bounds tap');
    } finally {
      globalThis.worldMetersToAbsCell = origWMC;
    }
  } finally {
    firstHandler.try = origTry;
  }
});

test('interactTap: dispatches handlers for a tap inside the play area (work-progress fires)', () => {
  // When a stale work wheel is in progress, work-progress is the FIRST handler
  // and returns true (consuming the tap) after calling abortWorkProgress.
  // This verifies the dispatch reaches at least the first handler for an
  // in-bounds tap, without needing the full scene graph (cell-resolve etc.)
  // that requires originPx / mPerPx / cellAt stubs.
  let aborted = false;
  const origWMC = globalThis.worldMetersToAbsCell;
  const origACC = globalThis.absCellCenterMeters;
  // Stub both coordinate helpers so interactTap can build its ctx without crashing.
  globalThis.worldMetersToAbsCell = () => ({ cellIX: 0, cellIY: 0 });
  globalThis.absCellCenterMeters  = () => ({ x: 0, y: 0 });
  try {
    const scene = Object.assign(makeScene(), {
      viewLeft: 0, viewTop: 0, viewSize: 500,
      screenToWorldMeters: () => ({ x: 0, y: 0 }),
      startWorldM: { x: 0, y: 0 }, playerM: { x: 0, y: 0 },
      feetOffsetM: 0,
      abortWorkProgress: () => { aborted = true; },
      _workProgress: { startT: performance.now() - 300 },  // stale → will abort
    });
    scene.save = { inv: [], selSlot: 0, picked: [], planted: [], opened: [], caught: [], tilled: [] };
    interactTap(scene, 100, 100);
    assert.truthy(aborted, 'abortWorkProgress called — work-progress handler ran for in-bounds tap');
  } finally {
    globalThis.worldMetersToAbsCell = origWMC;
    globalThis.absCellCenterMeters  = origACC;
  }
});

// ─── 10. Full handler-name snapshot (guards against accidental renames) ───────

test('TAP_HANDLERS: full handler-name list matches the known snapshot', () => {
  // This is a canary. If a handler is added, removed, or renamed, this test
  // fails loudly so the ordering tests above can be updated.
  const EXPECTED = [
    'work-progress',
    'grass-cover',
    'concealed',
    'treasure',
    'coindrop',
    'building-art',
    'creature',
    'disarm-obstacle',
    'wildplant',
    'staircase',
    'object',
    'cell-resolve',
    'disarm-trap',
    'building-zone',
    'fire-held',
    'pickup-rock',
    'pickup-scarecrow',
    'firepit',
    'place-furniture',
    'place-scarecrow',
    'extinguish-fire',
    'light-fire',
    'place-magic-trap',
    'place-barricade',
    'wand-sow',
    'place-rock',
    'planted',
    'fishing',
    'cave-wall',
    'road-repair',
    'flavor',
    'plant',
    'till',
    'zone-name',
  ];
  assert.eq(HANDLER_NAMES.length, EXPECTED.length,
    `handler count: expected ${EXPECTED.length}, got ${HANDLER_NAMES.length}. ` +
    `Diff: added=[${HANDLER_NAMES.filter(n=>!EXPECTED.includes(n))}] ` +
    `removed=[${EXPECTED.filter(n=>!HANDLER_NAMES.includes(n))}]`);
  for (let i = 0; i < EXPECTED.length; i++) {
    assert.eq(HANDLER_NAMES[i], EXPECTED[i],
      `handler at index ${i}: expected "${EXPECTED[i]}", got "${HANDLER_NAMES[i]}"`);
  }
});

// ─── 5. Cell-bounded tap targeting ───────────────────────────────────────────
// Every non-fauna target is hit-tested against its OWN CELL. The tap-precision
// disks this replaced (object 3.5 m, house 6 m, wild plant 4 m, treasure
// 7.5 m, plus tapReachM's cell-half-diagonal floor) had to reach the far corner
// of the target's own cell, which meant they also reached ~1 m INTO all four
// neighbours — so a tap on the empty cell above a tall tree / turret / market
// stall activated it. These tests pin both halves of the rule: the whole of the
// target's own cell hits, and nothing outside it does.

// A scene with a clean projection: 32 cells per 256 px tile → 8 px per cell,
// mPerPx 0.625 → a 5 m cell whose index is simply floor(metres / 5).
const makeGridScene = (over = {}) => Object.assign(makeScene(), {
  cellM: 5,
  cellsPerTile: 32,
  mPerPx: 5 / (WorldGen.TILE_PX / 32),
  originPx: { x: 0, y: 0 },
  startWorldM: { x: 0, y: 0 },
  playerM: { x: 2.5, y: 2.5 },
  feetOffsetM: 0,
  depth: 0,
}, over);

test('sameAbsCell: two points inside one cell match', () => {
  const scene = makeGridScene();
  assert.truthy(sameAbsCell(scene, 0.1, 0.1, 4.9, 4.9), 'opposite corners of cell (0,0) are the same cell');
});

test('sameAbsCell: a neighbouring cell never matches, however close the points', () => {
  const scene = makeGridScene();
  // 0.2 m apart, but astride the gridline at 5 m — a disk test would call this a hit.
  assert.falsy(sameAbsCell(scene, 4.9, 2.5, 5.1, 2.5), 'across the east gridline → different cells');
  assert.falsy(sameAbsCell(scene, 2.5, 4.9, 2.5, 5.1), 'across the south gridline → different cells');
});

test('findItemInTapCell: a corner tap in the item\'s own cell still hits it', () => {
  const orig = globalThis.WorldGen;
  try {
    const items = [{ x: 2.5, y: 2.5, id: 'w1' }];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { for (const it of items) cb(it); },
    });
    const scene = makeGridScene();
    const found = findItemInTapCell(scene, 'wildplants', { x: 4.9, y: 4.9 });
    assert.truthy(found !== null, 'far corner of the item cell is still the item cell');
    assert.eq(found.id, 'w1', 'the item in the tapped cell');
  } finally { globalThis.WorldGen = orig; }
});

test('findItemInTapCell: tall art does NOT make the cell above it tappable', () => {
  const orig = globalThis.WorldGen;
  try {
    // Item seated in cell (0,2); tap lands in cell (0,1), 2.6 m north of it —
    // comfortably inside the old 3.5 m object disk, outside its cell.
    const items = [{ x: 2.5, y: 12.5, id: 'tree1' }];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { for (const it of items) cb(it); },
    });
    const scene = makeGridScene();
    assert.eq(findItemInTapCell(scene, 'objects', { x: 2.5, y: 9.9 }), null,
      'the cell north of the sprite is not the sprite');
    assert.truthy(findItemInTapCell(scene, 'objects', { x: 2.5, y: 10.1 }) !== null,
      'one gridline further south IS its cell');
  } finally { globalThis.WorldGen = orig; }
});

test('findItemInTapCell: rejected items are skipped even in the tapped cell', () => {
  const orig = globalThis.WorldGen;
  try {
    const items = [{ x: 2.0, y: 2.0, id: 'picked' }, { x: 3.0, y: 3.0, id: 'fresh' }];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { for (const it of items) cb(it); },
    });
    const scene = makeGridScene();
    const found = findItemInTapCell(scene, 'wildplants', { x: 2.5, y: 2.5 }, (it) => it.id !== 'picked');
    assert.eq(found.id, 'fresh', 'the accepted item in the cell wins');
  } finally { globalThis.WorldGen = orig; }
});

test('staircase handler: fires on the stair\'s cell, not the cell above it', () => {
  const orig = globalThis.WorldGen;
  try {
    const items = [{ kind: 'staircase', dir: 'down', x: 2.5, y: 12.5, id: 's1' }];
    globalThis.WorldGen = Object.assign({}, orig, {
      forEachItem: (layer, cb) => { if (layer === 'objects') for (const it of items) cb(it); },
    });
    let descended = 0;
    const scene = makeGridScene({ changeDepth: () => { descended++; } });
    const save = { energy: 100, reachUpgrades: 0, inv: [], selSlot: 0 };
    scene.save = save;
    const h = TAP_HANDLERS.find(h => h.name === 'staircase');
    const at = (x, y) => Object.assign(makeCtx(scene, save), { wm: { x, y }, pWorldX: 2.5, pWorldY: 2.5 });

    assert.eq(h.try(at(2.5, 9.9)), false, 'tap one cell north of the stairs falls through');
    assert.eq(descended, 0, 'no level change from the neighbouring cell');
    assert.eq(h.try(at(4.9, 14.9)), true, 'a corner tap inside the stair cell is consumed');
    assert.eq(descended, 1, 'level changed once');
  } finally { globalThis.WorldGen = orig; }
});

// ─── 6. creature handler: tap the DRAWN body, not the foot cell ───────────────
// REGRESSION (this task): creatures are drawn feet-anchored (setOrigin 0.5,0.9)
// so the visible body sits well above the logical ground point. The old foot-
// centred tap disk missed the body and the tap fell through to the cell handler,
// tilling the tile UNDER the animal ("hard to tap, hits the tile below"). The
// handler now tests the tap against the sprite's drawn box. These tests drive
// the real 'creature' handler with a stubbed creatures layer + reach helpers.

// Run the creature handler against a single creature at world (0,0). The reach
// helpers are stubbed so tooFar() returns true (→ 'far') whenever the creature
// is FOUND — that lets us assert "found" (='far') vs "fell through" (=false)
// without exercising the full catch/feed flow. cellInReach=false forces 'far'.
function runCreatureTap(kind, wm, cellInReach, sceneOver = {}) {
  const orig = {
    WG: globalThis.WorldGen, CIR: globalThis.cellInReach, WMC: globalThis.worldMetersToAbsCell,
  };
  const scene = Object.assign(makeScene(), { feetOffsetM: 0, cellM: 7, cellPx: 32, flash: () => {} }, sceneOver);
  const save  = { caught: [], inv: [], selSlot: 0 };
  const ctx   = Object.assign(makeCtx(scene, save), { wm });
  const h = TAP_HANDLERS.find(x => x.name === 'creature');
  try {
    globalThis.WorldGen = Object.assign({}, orig.WG, {
      forEachItem: (layer, cb) => { if (layer === 'creatures') cb({ x: 0, y: 0, kind, id: `${kind}1` }); },
    });
    globalThis.cellInReach = () => cellInReach;
    globalThis.worldMetersToAbsCell = () => ({ cellIX: 0, cellIY: 0 });
    return h.try(ctx);
  } finally {
    globalThis.WorldGen = orig.WG;
    globalThis.cellInReach = orig.CIR;
    globalThis.worldMetersToAbsCell = orig.WMC;
  }
}

test('creature: a tap on the body ABOVE the foot resolves to the creature (chicken)', () => {
  // 1.6 m north of the foot ≈ 7 px up — the chicken body centre. This is OUTSIDE
  // the old 1.5 m foot disk, so before the fix the tap fell through (false).
  assert.eq(runCreatureTap('chicken', { x: 0, y: -1.6 }, false), 'far',
    'tap on the chicken body finds the creature (returns far, not false)');
});

test('creature: tall sprite (cow) is tappable far up its body', () => {
  // ~4.5 m north of the foot — high on the cow (its crown row sits ~5 m up:
  // SpriteLayout.creatureTapSpanPx off CREATURE_ART), well above any foot disk.
  assert.eq(runCreatureTap('cow', { x: 0, y: -4.5 }, false), 'far',
    'tap high on the cow body still finds the cow');
  // And the box stops at the ART, not the frame: a tap in the empty sky above
  // the crown falls through (the old hand table reached ~9 m up).
  assert.eq(runCreatureTap('cow', { x: 0, y: -7 }, false), false,
    'a tap above the cow\'s drawn crown is not the cow');
});

test('creature: a slime tap on the hopping blob resolves (not the tile below)', () => {
  assert.eq(runCreatureTap('slime', { x: 0, y: -2.5 }, false), 'far',
    'tap on the floated/hopping slime body finds the slime');
});

test('creature: a tap on the tile BELOW the foot does NOT grab the creature', () => {
  // 3 m south of the foot is below the sprite — must fall through (false) so the
  // cell handler can till it. (Only a small under-feet pad is forgiven.)
  assert.eq(runCreatureTap('chicken', { x: 0, y: 3 }, false), false,
    'tap well below the animal falls through to the cell handler');
});

test('creature: one consistent hit circle accepts near misses for animals, NPCs and enemies', () => {
  const px2m = 7 / 32;
  const padM = 4 * px2m;
  for (const kind of ['chicken', 'npc', 'slime']) {
    const span = SpriteLayout.creatureTapSpanPx(kind);
    const cy = (span.top + span.bottom) / 2 * px2m;
    const hitR = (span.bottom - span.top) / 2 * px2m + padM;
    assert.eq(runCreatureTap(kind, { x: hitR - 0.05, y: cy }, false), 'far', kind + ' inside horizontal edge');
    assert.eq(runCreatureTap(kind, { x: hitR + 0.05, y: cy }, false), false, kind + ' outside horizontal edge');
    assert.eq(runCreatureTap(kind, { x: 0, y: span.top * px2m - 0.7 }, false), 'far', kind + ' inside crown pad');
    assert.eq(runCreatureTap(kind, { x: 0, y: span.bottom * px2m + 0.7 }, false), 'far', kind + ' inside foot pad');
    assert.eq(runCreatureTap(kind, { x: 0, y: cy - hitR - 0.05 }, false), false, kind + ' above hit circle');
    assert.eq(runCreatureTap(kind, { x: 0, y: cy + hitR + 0.05 }, false), false, kind + ' below hit circle');
  }
});

test('creature: a turned heading-up map still taps the upright body (Tilly)', () => {
  // Heading-up keeps sprites upright on screen while the map turns. At a half
  // turn the body rises toward world SOUTH; a world-north box missed it and
  // the tap tilled the ground beside the neighbour.
  const turned = { _headingUp: true, mapRot: Math.PI };
  const enabled = HeadingUp.enabled;
  HeadingUp.enabled = true;
  try {
    assert.eq(runCreatureTap('npc', { x: 0, y: 2.5 }, false, turned), 'far',
      'tap on the upright body, south of the foot on a half-turned map, finds the NPC');
    assert.eq(runCreatureTap('npc', { x: 0, y: -2.5 }, false, turned), false,
      'world-north of the foot is below the sprite on a half-turned map');
    assert.eq(runCreatureTap('chicken', { x: -1.6, y: 0 }, false, { _headingUp: true, mapRot: Math.PI / 2 }), 'far',
      'a quarter turn puts the body world-west of the foot');
  } finally { HeadingUp.enabled = enabled; }
});

test('creature: a tap two cells to the side finds nothing (false)', () => {
  assert.eq(runCreatureTap('chicken', { x: 14, y: 0 }, false), false,
    'far-side tap does not grab the creature');
});

// ── ONE REACH GATE ──────────────────────────────────────────────────────────
// tooFar has no Euclidean fallback behind a `typeof cellInReach` guard
// (coords.js always loads first). The two rules DISAGREE: an object whose world point sits off its cell centre (a house
// FOOT, up to ~0.7·cellM away) could pass the cell gate and still trip the
// Euclidean one at the reach edge, flashing "just out of reach" only sometimes,
// depending on where the foot sat and on cardinal-vs-diagonal geometry.
//
// A source pin, because tooFar closes over a scene: the shape is the contract.
(function () {
const src = INTERACT_SRC;
const fn = src.slice(src.indexOf('function tooFar(ctx, x, y) {'));
const body = fn.slice(0, fn.indexOf('\n}\n') + 3);

test('reach: tooFar has exactly one rule, and it is the cell rule', () => {
  assert.truthy(/cellInReach\(scene, foot\.cellIX, foot\.cellIY\)/.test(body),
    'the foot cell decides');
  assert.truthy(/cellInReach\(scene, tap\.cellIX, tap\.cellIY\)/.test(body),
    'or the cell the player actually tapped');
  assert.falsy(/typeof cellInReach === ['"]function['"]/.test(body),
    'no guard around it — the helper is always there, so a guard only hides a second rule');
  assert.falsy(/distM2/.test(body), 'no Euclidean distance in the reach gate');
  assert.falsy(/REACH_FAR_M/.test(body), 'and no fixed-metre fallback radius');
});

test('reach: the removed rule leaves nothing behind to feed it', () => {
  // pCellCx / pCellCy were computed on EVERY tap and read only by the Euclidean
  // branch. REACH_FAR_M lived in app.js, which never loads headless — so the
  // fallback would have thrown rather than saved anything if it had ever run.
  assert.falsy(/pCellCx:|ctx\.pCellC[xy]/.test(src),
    'the player cell centre is no longer plumbed through ctx');
  assert.falsy(/\bREACH_FAR_M\b/.test(SCENE_SRC), 'and the constant is gone from app.js');
});
})();

// ─── ONE TOOL TAKES ANIMALS: THE BUG NET ────────────────────────────────────
// Weapons must not speed the crow/deer HUNT wheel. Weapons fight ENEMIES
// (combat.js); the net takes GAME and livestock alike, on the same slot the
// catch wheel already used. app.js/interact.js can't be driven headlessly this
// deep, so the wiring is pinned as source text.
test('hunt: the game wheel is the bug net\'s, not a weapon\'s', () => {
  const src = INTERACT_SRC;
  // WHICH kinds are game is no longer a set spelled out here: it is the
  // creature table, read through SpriteLayout.isGame (every wild animal by
  // default since Oct 2026) — beside what a kill of that kind drops (app.js
  // resolveDefeat), so the two halves of "it is hunted" cannot name
  // different kinds. The tap hunts unless the hand holds its favourite, a
  // producer's meal or other food.
  const huntStart = src.indexOf("if (!isTame && SpriteLayout.isGame(target.kind) && !likes && !producerMeal && !isEdible");
  const hunt = src.slice(huntStart, src.indexOf('// Plant produce gives the species yield', huntStart));
  assert.truthy(hunt.length > 0, 'found the hunt branch');
  assert.truthy(/&& Gear\.activeWeapon\(save\)\) \{/.test(hunt), 'armed');
  const game = Object.keys(SpriteLayout.CREATURE_BEHAVIOUR).filter((k) => SpriteLayout.isGame(k));
  for (const k of ['deer', 'crow', 'rabbit', 'chicken', 'cow']) assert.includes(game, k, `${k} is game`);
  for (const k of ['cat', 'dog', 'npc', 'slime', 'goblin']) assert.falsy(game.includes(k), `${k} is not`);
  // Named plainly since Sep 2026: an unowned slot is the bare-handed rung in
  // toolDurationMs, and "you own no net, so wear no badge" is answered once in
  // app.js _setWorkProgressIcon rather than re-tested here (see
  // work_badge.test.js — the duplicate is how the catch wheel came to disagree).
  assert.truthy(/const netSlot = 'net';/.test(hunt),
    'the hunt resolves the BUG NET slot');
  assert.truthy(/toolDurationMs\(r, netSlot\)/.test(hunt),
    'and times the wheel off it');
  // Comments still discuss the weapons (that history is why the pin exists),
  // so test the CODE: strip the // lines before looking for a weapon slot.
  const huntCode = hunt.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  assert.falsy(/relics?\.(sword|bow|staff)|r\.(sword|bow|staff)|'(sword|bow|staff)'/.test(huntCode),
    'no weapon slot may reach the hunt wheel — that is the bonus being removed');
  // The wheel's own tool badge must name the net too, or the wheel draws a
  // sword over a hunt the sword no longer speeds.
  assert.truthy(/durMs \* hpMul \* dmgMul, 0, netSlot, victim\)/.test(hunt),
    'the work wheel is handed the net slot');
});

test('hunt: the net times the wheel the same way the catch does', () => {
  // Both wheels read the same slot off the same ladder, so a net upgrade is
  // felt identically whether the animal is caught or hunted, and bare hands
  // stay possible at the tier-0 rung.
  assert.eq(toolDurationMs({}, 'net'), toolDurationMs({}, null),
    'no net = the bare-handed rung, never a refusal');
  assert.eq(toolDurationMs({ net: { tier: 1 } }, 'net'), TOOL_DURATION_MS[1], 'wood net');
  assert.eq(toolDurationMs({ net: { tier: 7 } }, 'net'), TOOL_DURATION_MS[7], 'frost net');
  // A weapon must not move it at all any more.
  assert.eq(toolDurationMs({ sword: { tier: 7 }, bow: { tier: 7 }, staff: { tier: 7 } }, 'net'),
    toolDurationMs({}, 'net'), 'a full weapon rack does nothing for a hunt');
});


test('shipwreck shrine: every reserved cell taps the same reward, outside cells stay empty', () => {
  const original = globalThis.WorldGen;
  const shrine = { kind:'grove_shrine', id:'one_daily_shrine', x:12.5, y:12.5,
    _shrineArt:'shipwreck', _shrineExtentCells:3 };
  try {
    globalThis.WorldGen = Object.assign({}, original, { forEachItem: (_, fn) => { fn(shrine); } });
    const scene = makeGridScene();
    for (let y=1;y<=3;y++) for (let x=1;x<=3;x++)
      assert.eq(findItemInTapCell(scene, 'objects', {x:x*5+.1,y:y*5+.1}), shrine);
    for (const [x,y] of [[0,2],[4,2],[2,0],[2,4]])
      assert.eq(findItemInTapCell(scene, 'objects', {x:x*5+2.5,y:y*5+2.5}), null);
    delete shrine._shrineArt;
    assert.eq(findItemInTapCell(scene, 'objects', {x:7.5,y:12.5}), null, 'fallback small shrine has one cell');
  } finally { globalThis.WorldGen = original; }
});


test('bush harvest takes five seconds bare-handed and keeps equipped axe speeds', () => {
  const original = globalThis.WorldGen;
  const plant = { kind: 'wildplant', crop: 'shrub', id: 'bush_harvest_timing', x: 2.5, y: 2.5 };
  try {
    globalThis.WorldGen = { ...original, forEachItem: (layer, cb) => { if (layer === 'wildplants') cb(plant); } };
    for (const tier of [null, 0, 1, 7]) {
      let duration, award;
      const save = { picked: [], energy: 100, relics: tier == null ? {} : { axe: { tier } } };
      const scene = makeGridScene({ save,
        startWorkProgress: (x, y, cb, ms) => { award = cb; duration = ms; },
      });
      assert.eq(TAP_HANDLERS.find(h => h.name === 'wildplant').try({ scene, save, wm: { x: 2.5, y: 2.5 }, sx: 0, sy: 0 }), true);
      assert.eq(duration, tier > 0 ? toolDurationMs(save.relics, 'axe') : 5000);
      if (!(tier > 0)) assert.lt(duration, toolDurationMs(save.relics, 'axe'), 'quicker than regular tree work');
      assert.eq(scene.invCount('wood'), 0, 'harvest waits for work to finish');
      award();
      assert.eq(save.picked.filter(id => id === plant.id).length, 1);
    }
  } finally { globalThis.WorldGen = original; }
});

test('medium mushroom bushes take shrub work and award wood and mushroom once without nests', () => {
  const original=globalThis.WorldGen;
  const plant={kind:'wildplant',crop:'mushroom_bush',_streetArt:'red_mushroom',id:'mushroom_bush_harvest',x:2.5,y:2.5};
  try {
    globalThis.WorldGen={...original,forEachItem:(layer,cb)=>{if(layer==='wildplants')cb(plant);}};
    for(const tier of [0,1]) {
      let award,duration,cost,relic;
      const save={picked:[],energy:100,relics:{axe:{tier}}};
      const scene=makeGridScene({save,startWorkProgress:(x,y,cb,ms,energy,tool)=>{award=cb;duration=ms;cost=energy;relic=tool;}});
      assert.eq(TAP_HANDLERS.find(h=>h.name==='wildplant').try({scene,save,wm:{x:2.5,y:2.5},sx:0,sy:0}),true);
      assert.eq(scene.invCount('mushroom'),0,'work must finish first');
      assert.eq(relic,'axe');assert.eq(duration,tier?toolDurationMs(save.relics,'axe'):5000);
      assert.eq(cost,tier?3:9);
      award();award();
      assert.eq(scene.invCount('mushroom'),1);assert.eq(scene.invCount('wood'),1);
      assert.eq(scene.invCount('mushroom_bush'),0,'the plant is not an inventory item');
      assert.eq(save.picked.filter(id=>id===plant.id).length,1);
    }
    assert.falsy(wildplantRule('mushroom_bush').nest,'mushroom bushes never roll nests');
  } finally {globalThis.WorldGen=original;}
});

test('giant mushroom harvest awards wood and mushroom once through axe work', () => {
  const original=globalThis.WorldGen;
  let award, duration, cost, relic;
  const plant={kind:'wildplant',crop:'giant_mushroom',id:'giant_harvest_test',x:2.5,y:2.5};
  const save={picked:[],energy:100,relics:{axe:{tier:1}}};
  const scene=makeGridScene({save,
    startWorkProgress:(x,y,cb,ms,energy,tool)=>{award=cb;duration=ms;cost=energy;relic=tool;},
  });
  try {
    globalThis.WorldGen={...original,forEachItem:(layer,cb)=>{if(layer==='wildplants')cb(plant);}};
    const context={scene,save,wm:{x:2.5,y:2.5},sx:0,sy:0};
    assert.eq(TAP_HANDLERS.find(h=>h.name==='wildplant').try(context),true);
    assert.eq(scene.invCount('wood'),0,'work must finish first');
    assert.eq(relic,'axe');assert.eq(duration,toolDurationMs(save.relics,'axe'));assert.eq(cost,3);
    award();award();
    assert.eq(scene.invCount('wood'),1);assert.eq(scene.invCount('mushroom'),1);
    assert.eq(scene.invCount('giant_mushroom'),0,'the plant itself is not an inventory item');
    assert.eq(save.picked.filter(id=>id===plant.id).length,1,'one persistent picked identity');
  } finally {globalThis.WorldGen=original;}
});

test('barricade: T4 tree work, strict weaker-tool gate and selected disarm kit', () => {
  const original = globalThis.WorldGen;
  const plant = {kind:'wildplant', crop:'barricade', id:'barricade_harvest_test', x:2.5, y:2.5};
  const handler = TAP_HANDLERS.find(h => h.name === 'wildplant');
  try {
    globalThis.WorldGen = {...original, forEachItem:(layer, cb) => { if (layer === 'wildplants') cb(plant); }};
    for (const tier of [2, 3, 4]) {
      let award, duration, cost, offer;
      const flashes = [];
      const save = {picked:[], energy:100, relics:{axe:{tier}}};
      const scene = makeGridScene({save,
        flash: m => flashes.push(m),
        startWorkProgress:(x,y,cb,ms,energy) => { award=cb; duration=ms; cost=energy; },
        showOfferModal: o => { offer=o; },
      });
      assert.eq(handler.try({scene,save,wm:{x:2.5,y:2.5},sx:0,sy:0}), true);
      if (tier < 4) {
        assert.falsy(award, `tier ${tier} refused strictly`);
        assert.falsy(offer, `tier ${tier} does not open a slow-grind modal`);
        assert.eq(flashes[0], 'Requires Gold axe.');
        continue;
      }
      assert.eq(duration, toolDurationMs(save.relics, 'axe'));
      const expected = toolEnergyExpected(tier, ENERGY_COST.chop) * 4;
      assert.inRange(cost, Math.floor(expected), Math.ceil(expected));
      assert.eq(scene.invCount('wood'), 0);
      award();
      const wood = scene.invCount('wood');
      assert.truthy(wood === 8 || wood === 12, 'full hardwood yield');
      award();
      assert.eq(scene.invCount('wood'), wood, 'completion cannot duplicate wood');
      assert.eq(save.picked.filter(id => id === plant.id).length, 1);
      assert.falsy(save.chopped, 'wildplant removal uses its picked ledger');
    }
    const save = {picked:[], energy:100, inv:[{id:'trap_disarm_kit',count:1}], selSlot:0};
    let worked = false;
    const scene = makeGridScene({save, buildInventoryDOM() {},
      startWorkProgress() { worked=true; }, spendEnergy() { throw Error('kit work is free'); }});
    assert.eq(handler.try({scene,save,wm:{x:2.5,y:2.5},sx:0,sy:0}), true);
    assert.falsy(worked);
    assert.includes(save.picked, plant.id);
    assert.eq(scene.invCount('wood'), 0, 'dismantling does not harvest wood');
  } finally { globalThis.WorldGen=original; }
});


test('spike bushes: strict minimum T1 axe refusal, ordinary bushes barehand work', () => {
  const original = globalThis.WorldGen;
  const handler = TAP_HANDLERS.find(h => h.name === 'wildplant');
  try {
    for (const art of [null, '_plantArt', '_streetArt']) {
      for (const tier of [0, 1]) {
        const plant = {kind:'wildplant',crop:'shrub',id:'thorn_gate_test',x:2.5,y:2.5};
        if (art) plant[art] = 'bramble';
        globalThis.WorldGen = {...original, forEachItem:(layer,cb) => { if (layer === 'wildplants') cb(plant); }};
        let worked = null, spent = 0, offer = null;
        const flashes = [];
        const save = {picked:[],energy:100,relics:{axe:{tier}}};
        const scene = makeGridScene({save, flash: m => flashes.push(m),
          startWorkProgress(x, y, cb, ms, energy) { worked = { ms, energy }; },
          spendEnergy(n) { spent += n; return true; }, showOfferModal(o) { offer = o; }});
        assert.eq(handler.try({scene,save,wm:{x:2.5,y:2.5},sx:0,sy:0}),true);
        const gated = !!art && tier < 1;
        assert.eq(!!worked, !gated, 'a bramble needs the Wood axe; a plain bush is barehand work');
        assert.falsy(offer, 'no slow-grind modal on strict tool gate');
        assert.eq(save.picked.length,0,'starting or refusing work never removes the bush');
        if (gated) {
          assert.eq(spent, 0, 'nothing spent on the refusal');
          assert.eq(flashes[0], 'Requires Wood axe.');
        } else {
          assert.eq(spent, worked.energy, 'the cost is the refund');
        }
      }
    }
  } finally { globalThis.WorldGen=original; }
});

test('light-fire: surface farming does not block the mirrored cave cell', () => {
  const entries = [...WorldGen.tileCache.entries()];
  WorldGen.tileCache.clear();
  try {
    for (const blocker of ['surface-crop', 'surface-tilling', 'same-floor-crop']) {
      const save = { inv: [{ id: 'flint_shard', count: 1 }], selSlot: 0,
        planted: blocker === 'surface-tilling' ? [] : [{ x: 5, y: 5, depth: blocker === 'same-floor-crop' ? 1 : 0 }] };
      const scene = makeScene({ depth: 1, cellM: 10,
        tilledSet: new Set(blocker === 'surface-tilling' ? ['0_0'] : []),
        placedRockSet: new Set(), buildInventoryDOM() {}, flash() {} });
      const ctx = Object.assign(makeCtx(scene, save), {
        cell: { type: TERRAIN.CAVE_FLOOR }, cellKey: '0_0', cwmx: 5, cwmy: 5,
      });
      const placed = TAP_HANDLERS.find(h => h.name === 'light-fire').try(ctx);
      assert.eq(placed, blocker !== 'same-floor-crop', blocker);
      assert.eq(save.fires.length, blocker === 'same-floor-crop' ? 0 : 1, blocker);
      assert.eq(Inventory.count(save, 'flint_shard'), blocker === 'same-floor-crop' ? 1 : 0, blocker);
      if (save.fires.length) assert.eq(save.fires[0].depth, 1);
    }
  } finally {
    WorldGen.tileCache.clear();
    for (const [key, entry] of entries) WorldGen.tileCache.set(key, entry);
  }
});

test('picked berry bushes on Small roads chop once instead of falling through to road soil refusal', () => {
  const original = globalThis.WorldGen;
  try {
    for (const crop of ['berry', 'poisonberry', 'goldenberry']) {
      let id = crop + '-road-bush';
      while (!isNestBush('shrub', id)) id += 'x';
      const plant = { kind: 'wildplant', crop, id, x: 2.5, y: 2.5 };
      globalThis.WorldGen = { ...original, forEachItem: (layer, cb) => { if (layer === 'wildplants') cb(plant); } };
      const save = { picked: [id], energy: 100, relics: { axe: { tier: 1 } },
        grassRegrowth: { [id]: Date.now() + 10000 } };
      let finish, duration; const messages = [];
      const scene = makeGridScene({ save, flash: msg => messages.push(msg),
        startWorkProgress: (x, y, cb, ms) => { finish = cb; duration = ms; },
        showBabyFound: () => { throw Error('Bare fruit bushes do not contain nest bonuses'); },
        awardShinyBonus: () => { throw Error('Fruit picking already handled shiny rewards'); },
      });
      const ctx = { scene, save, wm: { x: 2.5, y: 2.5 }, sx: 0, sy: 0,
        cell: { type: TERRAIN.ROAD, underRoad: true } };
      const consumed = TAP_HANDLERS.find(h => h.name === 'wildplant').try(ctx);
      if (!consumed) TAP_HANDLERS.find(h => h.name === 'flavor').try(ctx);
      assert.eq(consumed, true, 'the visible bare bush owns the tap');
      assert.falsy(messages.includes(TERRAIN_FLAVOR[TERRAIN.ROAD]), 'road soil does not intercept chopping');
      assert.eq(duration, toolDurationMs(save.relics, 'axe'));
      assert.eq(scene.invCount('wood'), 0, 'completion awards the wood');
      finish(); finish();
      assert.eq(scene.invCount('wood'), wildplantRewards('shrub')[0].qty, 'one wood reward despite repeat callbacks');
      assert.eq(scene.invCount(crop), 0, 'no repeat fruit reward');
      assert.eq(save.chopped.filter(x => x === id).length, 1);
      assert.eq(save.picked.filter(x => x === id).length, 1, 'original fruit stays spent');
      assert.eq(save.grassRegrowth[id], undefined, 'felling cancels fruit regrowth');
      const restored = JSON.parse(JSON.stringify(save));
      const sets = spentSets(scene, restored);
      assert.eq(Render.wildplantView(plant, sets), null, 'felled bush stays gone after reload');
      assert.truthy(isSpent(plant, sets));
      SaveState.regrowGrass(restored, Date.now() + 100000);
      assert.eq(Render.wildplantView(plant, spentSets(scene, restored)), null);
      assert.falsy(TAP_HANDLERS.find(h => h.name === 'wildplant').try(ctx), 'chopped plant no longer accepts taps');
    }
  } finally { globalThis.WorldGen = original; }
});

test('flavor: a themed path inside a Nexus still names itself when its mark was cleared', () => {
  const handler = TAP_HANDLERS.find(h => h.name === 'flavor');
  const row = StreetVariants.VARIANT_BY_ID.parkpath;
  const N = 8, unit = 4096 / N, mid = 4.5 * unit;
  // A path down column 4 of the tile; the Nexus has zeroed every mark.
  const rec = { size: 'path', key: 'p', variant: row.id, halfW: 1,
    line: [{ x: mid, y: 0 }, { x: mid, y: 4096 }] };
  const entry = { cellsPerEdge: N, grid: new Uint8Array(N * N).fill(TERRAIN.GRASS),
    roadClass: new Uint8Array(N * N), streetMarks: new Uint8Array(N * N),
    streetIndex: { extent: 4096, lines: [], dressingLines: [rec] } };
  for (let iy = 0; iy < N; iy++) entry.grid[iy * N + 4] = TERRAIN.PATH;
  entry.grid[0] = TERRAIN.PATH;   // a stray path cell no themed line reaches
  const key = WorldGen.tileKey(7, 9), prev = WorldGen.tileCache.get(key);
  WorldGen.tileCache.set(key, entry);
  try {
    const said = [];
    const scene = { depth: 0, flash: text => said.push(text) };
    const tap = (ix, iy) => handler.try({ scene, sx: 0, sy: 0, save: {}, at: { furnitureIdx: -1 },
      cell: { tx: 7, ty: 9, ix, iy, type: entry.grid[iy * N + ix], loaded: true } });
    assert.truthy(tap(4, 3));
    assert.eq(said.pop(), row.title, 'the path keeps its name under the Nexus');
    assert.eq(StreetVariants.streetStoryAt(entry, 4, 3), null, 'the feet story stays with the Nexus');
    assert.truthy(tap(0, 0));
    assert.eq(said.pop(), TERRAIN_FLAVOR[TERRAIN.PATH], 'a path beyond the line\'s reach keeps its ground line');
  } finally {
    if (prev) WorldGen.tileCache.set(key, prev); else WorldGen.tileCache.delete(key);
  }
});

test('flavor: a tapped road cell names its street variant, as the feet story reads it', () => {
  const handler = TAP_HANDLERS.find(h => h.name === 'flavor');
  const row = StreetVariants.VARIANT_BY_ID.paralysis_path;
  const N = 4, entry = { cellsPerEdge: N, grid: new Uint8Array(N * N).fill(TERRAIN.ROAD),
    roadClass: new Uint8Array(N * N), streetMarks: new Uint8Array(N * N) };
  entry.streetMarks[1 * N + 2] = StreetVariants.STREET_VARIANTS.indexOf(row) + 1;
  const key = WorldGen.tileKey(7, 9), prev = WorldGen.tileCache.get(key);
  WorldGen.tileCache.set(key, entry);
  try {
    const said = [];
    const scene = { depth: 0, flash: text => said.push(text) };
    const tap = (ix, iy) => handler.try({ scene, sx: 0, sy: 0, save: {}, at: { furnitureIdx: -1 },
      cell: { tx: 7, ty: 9, ix, iy, type: TERRAIN.ROAD, loaded: true } });
    assert.truthy(tap(2, 1));
    assert.eq(said.pop(), row.title);
    assert.eq(StreetVariants.streetStoryAt(entry, 2, 1), row, 'the feet story shares the row');
    assert.truthy(tap(0, 0));
    assert.eq(said.pop(), TERRAIN_FLAVOR[TERRAIN.ROAD], 'an unthemed road keeps its ground line');
  } finally {
    if (prev) WorldGen.tileCache.set(key, prev); else WorldGen.tileCache.delete(key);
  }
});

// A road tap is read at the tap's own point inside the cell
// (StreetVariants.roadAtPoint): each band that reaches the cell is tested
// there, the nearest centreline holding the point names it, and a tap on the
// cell's ground beside every band is no road tap at all.
(() => {
  const N = 8, E = N * 7, unit = 4096 / N;
  // A minor road along row 4.5 and a footway down column 2.5 cross in cell
  // (2, 4); a park-path section is dressed over the footway, and the road
  // carries a themed section of its own only east of column 5.
  const road = { type: 2, tags: { class: 'minor' }, geom: [[{ x: 0, y: 4.5 * unit }, { x: 4096, y: 4.5 * unit }]] };
  const path = { type: 2, tags: { class: 'path', subclass: 'footway' }, geom: [[{ x: 2.5 * unit, y: 0 }, { x: 2.5 * unit, y: 4096 }]] };
  const park = StreetVariants.VARIANT_BY_ID.parkpath, themed = StreetVariants.VARIANT_BY_ID.burned;
  const entry = () => ({ cellsPerEdge: N, tileEdgeM: E, layers: [{ name: 'transportation', extent: 4096, features: [road, path] }],
    streetIndex: { extent: 4096, lines: [], dressingLines: [
      { fi: 1, size: 'path', variant: park.id, halfW: WorldGen.roadOverlayWidthM(path.tags) / 2, line: path.geom[0] },
      { fi: 0, size: 'minor', variant: themed.id, halfW: WorldGen.roadOverlayWidthM(road.tags) / 2,
        line: [{ x: 5 * unit, y: 4.5 * unit }, { x: 4096, y: 4.5 * unit }] }] } });

  test('road tap: the band under the tap point names the road, not the cell', () => {
    const e = entry(), at = (x, y) => StreetVariants.roadAtPoint(e, x, y);
    assert.eq(at(4.2, 4.5)?.tier, TERRAIN.ROAD, 'on the road');
    assert.eq(at(4.2, 4.5).row, null, 'a plain stretch names no theme');
    assert.eq(at(6.2, 4.6).row, themed, 'its themed section names itself');
    assert.eq(at(4.2, 4.95), null, 'the same cell, beside the band: off the road');
    assert.eq(at(4.2, 4.05), null, 'and beside it on the other kerb');
  });

  test('road tap: in a cell two ways cross, the tap picks the one it is on', () => {
    const e = entry(), at = (x, y) => StreetVariants.roadAtPoint(e, x, y);
    const onPath = at(2.5, 4.05);
    assert.eq(onPath?.tier, TERRAIN.PATH, 'north of the road, on the footway');
    assert.eq(onPath.row, park, 'which keeps its park-path name');
    const onRoad = at(2.9, 4.5);
    assert.eq(onRoad?.tier, TERRAIN.ROAD, 'east of the footway, on the road');
    assert.eq(onRoad.row, null, 'the footway\'s theme does not leak onto it');
    assert.eq(at(2.55, 4.5).row, null, 'nor at the crossing\'s centre, where the road\'s centreline is nearer');
    assert.eq(at(2.9, 4.05), null, 'the cell\'s corner beside both bands is ground');
  });

  test('road tap: a narrow footway is hit within a fingertip of its centreline', () => {
    const e = entry(), at = (x, y) => StreetVariants.roadAtPoint(e, x, y);
    // 0.3 cells = 2.1 m off a 2 m footway's centreline: off its drawn band,
    // inside the tap reach, so the path still names itself.
    const near = at(2.8, 1.5);
    assert.eq(near?.tier, TERRAIN.PATH, 'a near-miss lands on the path');
    assert.eq(near.row, park, 'and reads its park-path name');
    assert.eq(at(2.95, 1.5), null, 'well past the reach is ground');
  });

  test('road tap: without line geometry the cell still decides', () => {
    assert.eq(StreetVariants.roadAtPoint({ cellsPerEdge: N, tileEdgeM: E }, 1, 1), undefined);
  });

  test('flavor: a tap on a road cell but off every band reads as the ground beside the road', () => {
    const handler = TAP_HANDLERS.find(h => h.name === 'flavor');
    const said = [];
    const scene = { depth: 0, flash: text => said.push(text), neighborNonRoadType: () => TERRAIN.GRASS };
    const base = { scene, sx: 0, sy: 0, save: {}, at: { furnitureIdx: -1 }, cellIX: 4, cellIY: 4,
      cell: { tx: 7, ty: 9, ix: 4, iy: 4, type: TERRAIN.ROAD, loaded: true } };
    assert.truthy(handler.try({ ...base, _roadUnderTap: null }));
    assert.eq(said.pop(), ROADSIDE_FLAVOR, 'the grass verge beside the band');
    assert.truthy(handler.try({ ...base, _roadUnderTap: { tier: TERRAIN.PATH, row: null } }));
    assert.eq(said.pop(), TERRAIN_FLAVOR[TERRAIN.PATH], 'a plain footway the tap is on reads as one, whatever the cell');
    assert.truthy(handler.try({ ...base, _roadUnderTap: { tier: TERRAIN.ROAD, row: StreetVariants.VARIANT_BY_ID.burned } }));
    assert.eq(said.pop(), StreetVariants.VARIANT_BY_ID.burned.title, 'a themed road names its variant');
    const underBand = { ...base, cell: { ...base.cell, type: TERRAIN.ROCKY_GROUND, underRoad: true }, _roadUnderTap: null };
    assert.truthy(handler.try(underBand));
    assert.eq(said.pop(), TERRAIN_FLAVOR[TERRAIN.ROCKY_GROUND], "a band cell's own ground when the tap misses the band");
  });

  test('road-repair: a tap beside the band is not a road tap', () => {
    const handler = TAP_HANDLERS.find(h => h.name === 'road-repair');
    let offered = 0;
    const scene = { depth: 0, save: { relics: { hammer: { tier: 1 } } }, _offerRoadRepair: () => ++offered };
    const cell = { tx: 7, ty: 9, ix: 4, iy: 4, type: TERRAIN.ROAD, loaded: true };
    const was = Trail.repairEnabled;
    Trail.repairEnabled = () => false;
    try {
      assert.falsy(handler.try({ scene, cell, _roadUnderTap: null }), 'off the band: falls through');
      assert.truthy(handler.try({ scene, cell, _roadUnderTap: { tier: TERRAIN.ROAD, row: null } }), 'on it: offered');
      assert.eq(offered, 1);
    } finally { Trail.repairEnabled = was; }
  });
})();

test('placeables: all 7 placeables share one walkable-empty-ground rule', () => {
  const cases = [
    ['place-furniture', 'bed_quilted'],
    ['place-scarecrow', 'scarecrow'],
    ['light-fire', 'flint_shard'],
    ['place-magic-trap', 'magic_trap'],
    ['place-barricade', 'barricade'],
    ['wand-sow', 'grass_wand'],
    ['place-rock', 'rubble'],
  ];
  const old = WorldGen.tileCache.get(WorldGen.tileKey(0, 0));
  try {
    for (const [name, itemId] of cases) {
      const h = TAP_HANDLERS.find(x => x.name === name);
      for (const [label, terrain, occupied] of [['open grass', TERRAIN.GRASS, false], ['water', TERRAIN.WATER, false], ['road', TERRAIN.ROAD_MD, false], ['occupied', TERRAIN.GRASS, true]]) {
        const entry = { grid: new Uint8Array(1024).fill(terrain), cellsPerEdge: 32,
          objects: occupied ? [{ kind: 'tree', id: 'blocker', x: 2.5, y: 2.5 }] : [], wildplants: [], traps: [] };
        WorldGen.tileCache.set(WorldGen.tileKey(0, 0), entry);
        const save = SaveState.defaults({ energy: 100, inv: [{ id: itemId, count: 2 }], selSlot: 0 });
        const scene = Object.assign(makeScene({ save }), {
          depth: 0, cellM: 5, cellsPerTile: 32, tileEdgeM: 160,
          mPerPx: 5 / (WorldGen.TILE_PX / 32), originPx: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 },
          tilledSet: new Set(), placedRockSet: new Set(), buildInventoryDOM() {},
        });
        const ctx = { scene, save, sx: 0, sy: 0, cwmx: 2.5, cwmy: 2.5, cellKey: '0_0',
          cell: { tx: 0, ty: 0, ix: 0, iy: 0, type: terrain, underRoad: false } };
        h.try(ctx);
        assert.eq(!!ctx.dirty, label === 'open grass', `${name} on ${label}`);
      }
    }
  } finally {
    if (old) WorldGen.tileCache.set(WorldGen.tileKey(0, 0), old);
    else WorldGen.tileCache.delete(WorldGen.tileKey(0, 0));
  }
});
