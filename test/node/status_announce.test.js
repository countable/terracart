// A STATUS ANNOUNCES ITSELF when it lands — on the player and on a creature.
//
// Player: _announceStatuses (app.js, every frame from _tickConditions) reads
// the two owning tables — Conditions.DEFINITIONS (a row newly active) and
// Buffs.KINDS (an expiry newly set or pushed out) — and for each landing
// calls _flashPlayerStatus: the body flicks the row's own colour for
// Combat.STATUS_FLASH_MS (the aura's `flicked` channel) and the row's word
// pops on the player's cell (_popCellNumber). No call at any writer.
// Creature: every applier (Combat.applySleep / applyCharm / applyPsychosis /
// ignite, PotionEffects.apply, the frost and fear in app.js) calls
// Combat.flagStatus with its look (Combat.STATUS_LOOKS, or the Conditions /
// Buffs row); render.js drawCreatures flicks the body and pops the word
// through _popCreatureText — the damage number's lane.
(function () {
const app = SCENE_SRC;
const T0 = 1_700_000_000_000;

test('status looks: one table of word and ink, the burn and the buffs borrowed from theirs', () => {
  for (const [id, look] of Object.entries(Combat.STATUS_LOOKS)) {
    assert.truthy(typeof look.label === 'string' && look.label.length > 0 && look.label.length <= 10, `${id}: a short word`);
    assert.truthy(/^#[0-9a-f]{6}$/.test(look.color), `${id}: an ink`);
  }
  assert.eq(Combat.STATUS_LOOKS.frozen.color, '#' + FROZEN_TINT.toString(16).padStart(6, '0'), 'frozen wears the ice the body holds');
  const burn = Combat.statusLook('burning');
  assert.eq(burn.label, Conditions.DEFINITIONS.burning.label, 'a burn is the Conditions row');
  assert.eq(burn.color, Conditions.DEFINITIONS.burning.ink);
  assert.eq(Combat.statusLook('sleep'), Combat.STATUS_LOOKS.sleep);
  assert.eq(Combat.statusLook('nothing'), null);
  assert.inRange(Combat.STATUS_FLASH_MS, 200, 800, 'a flick, not a state');
  // The marker that stays over a sleeper's or an ally's head reads the same inks.
  const c = { id: 'm', kind: 'goblin', _sleepUntil: T0 + 1, _charmUntil: 0 };
  assert.eq(Render.flowerStatusMarker(c, T0).color, Combat.STATUS_LOOKS.sleep.color);
  c._charmUntil = T0 + 1; c._sleepUntil = 0;
  assert.eq(Render.flowerStatusMarker(c, T0).color, Combat.STATUS_LOOKS.charm.color);
  assert.falsy(/'#bcdfff'|'#ff91b8'/.test(RENDER_SRC), 'render.js keeps no ink of its own for them');
});

test('status looks: flagStatus arms the flick and queues the word once', () => {
  const c = { id: 'f', kind: 'goblin' };
  assert.eq(Combat.statusFlashTint(c, 1000), null);
  assert.truthy(Combat.flagStatus(c, Combat.STATUS_LOOKS.fear, 1000));
  assert.eq(Combat.statusFlashTint(c, 1000), 0xc77dff, 'the look\'s ink as a tint');
  assert.eq(Combat.statusFlashTint(c, 1000 + Combat.STATUS_FLASH_MS - 1), 0xc77dff);
  assert.eq(Combat.statusFlashTint(c, 1000 + Combat.STATUS_FLASH_MS), null, 'and then it has passed');
  assert.eq(c._statusPop.label, 'Fear'); assert.eq(c._statusPop.color, '#c77dff'); assert.eq(c._statusPop.atT, 1000);
  assert.falsy(Combat.flagStatus(null, Combat.STATUS_LOOKS.fear));
  assert.falsy(Combat.flagStatus(c, null));
});

test('status looks: every creature applier flags its look', () => {
  const foe = () => ({ id: 'g', kind: 'goblin', x: 0, y: 0 });
  let c = foe(); Combat.applySleep(c, T0);
  assert.eq(c._statusPop?.label, 'Sleep');
  c = foe(); Combat.applyCharm(c, T0);
  assert.eq(c._statusPop?.label, 'Charm');
  c = foe(); Combat.applyPsychosis(c, 5000, 1000);
  assert.eq(c._statusPop?.label, 'Psychosis');
  // A FRESH burn says so; being re-stoked by exposure does not say it
  // again, and neither does a hit that banks on a burn already going.
  c = foe(); assert.truthy(Combat.ignite(c, 1000, 'fire'));
  assert.eq(c._statusPop?.label, Conditions.DEFINITIONS.burning.label);
  c._statusPop = null;
  assert.falsy(Combat.ignite(c, 1500, 'fire', { stack: false }));
  assert.eq(c._statusPop, null, 'already alight: no second word');
  assert.truthy(Combat.ignite(c, 1600, 'player'), 'a hit banks');
  assert.eq(c._statusPop, null, 'and still says nothing new');
  // A thrown potion's buff wears the Buffs row that reads the same field.
  const scene = { save: { energy: 100, caught: [] }, cellM: 10, startWorldM: { x: 0, y: 0 }, playerM: { x: 0, y: 0 } };
  c = foe(); assert.truthy(PotionEffects.apply(scene, c, 'speed_potion', T0));
  assert.eq(c._statusPop?.label, Buffs.KINDS.speed.name);
  assert.eq(c._statusPop?.color, Buffs.KINDS.speed.color);
  c = foe(); PotionEffects.apply(scene, c, 'giant_potion', T0);
  assert.eq(c._statusPop?.label, Buffs.KINDS.giant.name);
  c = foe(); PotionEffects.apply(scene, c, 'healing_potion', T0);
  assert.eq(c._statusPop, undefined, 'healing is not a status');
  // The frost (the powder and the magic trap's hold) and fear in app.js.
  // Every applier is Combat.applyX (applyStatus: the field, the cancel, the
  // flick and the word) — the powders' CAST_ROWS and the magic trap alike.
  const casts = app.match(/\nconst CAST_ROWS = \{[\s\S]*?\n\};/)[0];
  assert.truthy(/frost_powder: [\s\S]*?Combat\.applyFrost\(c, CONSUMABLE_SPEC\.frost_powder\.durationMs, now\)/.test(casts), 'frost powder lands the frost status');
  const trap = app.match(/\n  _tickMagicTraps\(\) \{([\s\S]*?)\n  \}\n/)[1];
  assert.truthy(/Combat\.applyFrost\(c, MAGIC_TRAP_HOLD_MS\);/.test(trap), 'the magic trap\'s hold lands the frost status');
  assert.truthy(/fear_scroll: [\s\S]*?Combat\.applyFear\(c, CONSUMABLE_SPEC\.fear_scroll\.durationMs, now\)/.test(casts), 'fear lands the fear status');
  assert.falsy(/_frozenUntil =|_fearUntilT =/.test(app), 'no raw status write in the scene');
});

test('status looks: drawCreatures flicks the body over every state and pops the word once, never late', () => {
  const body = RENDER_SRC.match(/    const chilled = Combat\.isChilled\(c, Date\.now\(\)\);[\s\S]*?Render\.setShine\(s, [^;]+;/);
  assert.truthy(body, 'live creature tint block exists');
  const paint = new Function('c', 's', 'performance', 'Date', 'Combat', 'Conditions',
    'FROZEN_TINT', 'SHINY_TINT', 'npcArt', 'creatureTint', 'Render', 'scene', 'pet', 'vivid', body[0]);
  const draw = (c, now, scene) => {
    const sprite = { tint: null, setTint(t) { this.tint = t; }, setTintFill() {} };
    paint(c, sprite, { now: () => now }, { now: () => now }, Combat, Conditions,
      FROZEN_TINT, SHINY_TINT, null, () => 0x123456, { setShine() {} }, scene, !!c.pet, false);
    return sprite.tint;
  };
  const pops = [];
  const scene = { _popCreatureText: (c, text, color, tier) => pops.push({ id: c.id, text, color, tier }) };
  const c = { id: 'ice', kind: 'goblin', _frozenUntil: 10 ** 9, shiny: true };
  Combat.flagStatus(c, Combat.STATUS_LOOKS.frozen, 1000);
  assert.eq(draw(c, 1100, scene), FROZEN_TINT, 'the flick in the status\'s ink wins over ice and sheen');
  assert.eq(pops.length, 1); assert.eq(pops[0].text, 'Chilled'); assert.eq(pops[0].color, Combat.STATUS_LOOKS.frozen.color);
  assert.eq(pops[0].tier, 'creatureStatus');
  assert.includes(app, "TOAST_TIER.creatureStatus = { ...TOAST_TIER.damage, font: 'bold 20px' }");
  assert.eq(c._statusPop, null, 'the word is queued once');
  assert.eq(draw(c, 1200, scene), FROZEN_TINT);
  assert.eq(pops.length, 1, 'and popped once');
  assert.eq(draw(c, 1000 + Combat.STATUS_FLASH_MS, scene), FROZEN_TINT, 'the flick passes; the ice stays (the same ink here)');
  const d = { id: 'late', kind: 'goblin' };
  Combat.flagStatus(d, Combat.STATUS_LOOKS.sleep, 1000);
  assert.eq(draw(d, 5000, scene), 0x123456, 'first drawn long after it landed (off screen then)');
  assert.eq(pops.length, 1, 'a stale word is dropped, not popped late');
  assert.eq(d._statusPop, null);
  const e = { id: 'now', kind: 'goblin' };
  Combat.flagStatus(e, Combat.STATUS_LOOKS.psychosis, 2000);
  assert.eq(draw(e, 2010, scene), 0xc6ff4d);
  assert.eq(pops[1].text, 'Psychosis');
  assert.eq(draw(e, 2010, {}), 0xc6ff4d, 'a scene with no pop lane (headless) still paints');
  // The damage number is the same lane in its "-N" dress.
  assert.truthy(/\n  _popDamageNumber\(c, amount\) \{\n    return this\._popCreatureText\(c, `-\$\{amount\}`, UI_DANGER_INK\);/.test(app));
});

test('status announce: the player\'s landings are read off the two tables, first pass silent', () => {
  const body = app.match(/\n  _announceStatuses\(\) \{([\s\S]*?)\n  \}\n/);
  assert.truthy(body, '_announceStatuses exists');
  const slack = Number(app.match(/const STATUS_EXTEND_SLACK_MS = (\d+);/)[1]);
  const announce = new Function('Conditions', 'Buffs', 'STATUS_EXTEND_SLACK_MS', body[1]);
  const realNow = Date.now;
  Date.now = () => T0;
  try {
    const flashes = [], stories = [];
    const scene = { save: { energy: 100 }, _flashPlayerStatus: (label, color) => flashes.push({ label, color }),
      _queueStatusStory: id => stories.push(id) };
    const run = () => announce.call(scene, Conditions, Buffs, slack);
    // Loaded with a potion running and a poison on: stock is taken, nothing announced.
    scene.save.speedPotionUntil = T0 + 30_000;
    Conditions.apply(scene.save, 'poison', T0);
    run();
    assert.eq(flashes.length, 0, 'the first pass only takes stock');
    run();
    assert.eq(flashes.length, 0, 'still running: not news');
    // A burn lands: its row's word and ink.
    Conditions.apply(scene.save, 'burning', T0);
    run();
    assert.eq(flashes.length, 1);
    assert.eq(flashes[0].label, Conditions.DEFINITIONS.burning.label);
    assert.eq(flashes[0].color, Conditions.DEFINITIONS.burning.ink);
    // A second Speed on top of the first pushes the expiry out: announced.
    scene.save.speedPotionUntil = T0 + 60_000;
    run();
    assert.eq(flashes.length, 2); assert.eq(flashes[1].label, Buffs.KINDS.speed.name); assert.eq(flashes[1].color, Buffs.KINDS.speed.color);
    // Rewritten to (near) the same deadline: not news.
    scene.save.speedPotionUntil = T0 + 60_000 + slack;
    run();
    assert.eq(flashes.length, 2);
    // A new buff — the torch, an in-memory scene timer — lands.
    scene._torchUntil = T0 + 10_000;
    run();
    assert.eq(flashes.length, 3); assert.eq(flashes[2].label, Buffs.KINDS.torch.name);
    // Expired and cured: nothing; back again later: announced again.
    scene.save.speedPotionUntil = 0; scene._torchUntil = 0;
    Conditions.cure(scene.save, 'burning');
    run();
    assert.eq(flashes.length, 3);
    Conditions.apply(scene.save, 'burning', T0);
    run();
    assert.eq(flashes.length, 4);
    assert.eq(stories.join(','), 'burning,speed,torch,burning');
  } finally { Date.now = realNow; }
  // Driven from the condition tick, ahead of the status row.
  const tick = app.match(/\n  _tickConditions\(\) \{([\s\S]*?)\n  \}\n/)[1];
  assert.truthy(/this\._announceStatuses\(\);\s*\n\s*this\._syncStatusRow\(\);/.test(tick), 'every frame, before the row');
  // The writer leaves both the map word and the first-time lesson to the landing.
  const apply = app.match(/\n  _applyCondition\(id, options = \{\}\) \{([\s\S]*?)\n  \}\n/)[1];
  assert.falsy(/flashAtPlayer/.test(apply), 'the announcement is the one word');
  assert.falsy(/showMessageModal/.test(apply), 'poison no longer interrupts another open dialog');
});

test('status stories: every effect has its own painting and a held or reloaded queue shows each once', () => {
  const statusStoryKey = (0, eval)(app.match(/const statusStoryKey = (.*);/)[1]);
  const enqueue = (0, eval)('({' + app.match(/\n  (_enqueueCeremony\([^\n]*[\s\S]*?\n  \})\n/)[1] + '})')._enqueueCeremony;
  const make = save => ({ save, panels: [], busy: false,
    _queueStatusStory: liftSceneMethod('_queueStatusStory', { statusStoryKey }),
    _firstStatusStories: liftSceneMethod('_firstStatusStories', { statusStoryKey }),
    _enqueueCeremony: enqueue,
    _drainCeremonies: liftSceneMethod('_drainCeremonies'),
    _dialogOpen() { return this.busy; },
    showMessageModal(panel) { this.panels.push(panel); },
  });
  const ids = [...Object.keys(Conditions.DEFINITIONS), ...Object.keys(Buffs.KINDS)];
  const before = make({});
  before.busy = true;
  for (const id of ids) {
    before._queueStatusStory(id);
    before._queueStatusStory(id);
  }
  before._firstStatusStories();
  before._drainCeremonies();
  assert.eq(before.panels.length, 0);
  assert.eq(before.save.firstStatusesPending.length, ids.length);
  const resumed = make(JSON.parse(JSON.stringify(before.save)));
  resumed._firstStatusStories();
  resumed._drainCeremonies();
  for (const [i, id] of ids.entries()) {
    assert.eq(resumed.panels.length, i + 1, 'one introduction at a time');
    const panel = resumed.panels[i];
    assert.eq(panel.art, `effect_${id}`);
    const size = webpDims(`assets/art/${panel.art}.webp`);
    assert.truthy(size && size.w * 3 === size.h * 4, `${id} has a 4:3 painting`);
    assert.includes(panel.body, Conditions.DEFINITIONS[id] ? Conditions.describe(id) : Buffs.describe(id));
    if (id === 'poison') assert.includes(panel.body, 'healthcare');
    panel.onDismiss();
    resumed._queueStatusStory(id);
  }
  assert.eq(resumed.save.firstStatusesPending.length, 0, 'extensions and reacquisitions earn no new story');
  const legacy = make({ poisonLearned: true, storySeen: { trap: 1 } });
  legacy._queueStatusStory('poison');
  legacy._queueStatusStory('pinned');
  assert.falsy(legacy.save.firstStatusesPending, 'existing poison and trap lessons count');
});

test('status announce: _flashPlayerStatus flicks the body in the row\'s ink and pops the word, chipped, over the player', () => {
  const body = app.match(/\n  _flashPlayerStatus\(label, color, bg\) \{([\s\S]*?)\n  \}\n/);
  assert.truthy(body, '_flashPlayerStatus exists');
  const flash = new Function('label', 'color', 'bg', 'Combat', 'performance', 'playerReachCell', body[1]);
  const pops = [];
  const scene = { startWorldM: {}, originPx: {}, _popStatusWord: (...a) => pops.push(a) };
  flash.call(scene, 'Poison', '#d9b1ff', '#22132ee8', Combat, { now: () => 5000 }, () => ({ cellIX: 3, cellIY: 4 }));
  assert.eq(scene._statusFlashUntilT, 5000 + Combat.STATUS_FLASH_MS, 'the foe\'s flick length');
  assert.eq(scene._statusFlashTint, 0xd9b1ff);
  assert.eq(pops.length, 1);
  assert.eq(pops[0].join('|'), 'Poison|#d9b1ff|#22132ee8|3|4', 'the word, in its ink and chip, on the player\'s cell');
  // Before the camera exists the word still pops, at the toast's default seat.
  const bare = { _popStatusWord: (...a) => pops.push(a) };
  flash.call(bare, 'Speed', '#9fe8ff', '#0b2a3ae8', Combat, { now: () => 5000 }, () => { throw new Error('not asked'); });
  assert.eq(pops[1][3], undefined);
  // The word is a STATUS toast at the energy pop's seat (above the head on
  // the player's cell), not a cell number: bigger, chipped in the row's
  // colours, and held longer than the "-N" it lands beside.
  const pop = app.match(/\n  _popStatusWord\(text, color, bg, ix, iy\) \{([\s\S]*?)\n  \}\n/);
  assert.truthy(pop, '_popStatusWord exists');
  assert.truthy(/const at = this\._energyPopAt\(ix, iy\);\s*\n\s*return this\._toast\(text, \{ tier: 'status', color, bg, \.\.\.at \}\);/.test(pop[1]), 'the status tier, chipped, at the head seat');
  const tier = app.match(/\n  status:  \{ font: 'bold (\d+)px'[^\n]*\n[^\n]*\n[^\n]*hold: (\d+), fade: (\d+), rise: (\d+)/);
  const cell = app.match(/\n  cell:    \{ font: 'bold (\d+)px'[^\n]*\n[^\n]*\n[^\n]*hold: (\d+), fade: (\d+), rise: (\d+)/);
  assert.truthy(tier && cell, 'both tiers in the table');
  assert.eq(+tier[1], 24, 'double the original 12px status word');
  assert.gt(+tier[2] + +tier[3], 2 * (+cell[2] + +cell[3]), 'on screen at least twice as long');
  // The announcement hands each row's chip colours through: a condition's
  // bg, a buff's stroke at the status row's alpha (the chips _syncStatusRow builds).
  const announce = app.match(/\n  _announceStatuses\(\) \{([\s\S]*?)\n  \}\n/)[1];
  assert.truthy(/this\._flashPlayerStatus\(def\.label, def\.ink, def\.bg\)/.test(announce), 'a condition wears its row chip');
  assert.truthy(/this\._flashPlayerStatus\(k\.name, k\.color, k\.stroke \+ 'e8'\)/.test(announce), 'a buff wears its row chip');
  for (const def of Object.values(Conditions.DEFINITIONS)) assert.truthy(def.bg && def.ink && def.label, 'every condition row has a label, ink and chip');
  // The aura reads the flick between the hit and the states.
  const aura = app.match(/\n  _updatePlayerAura\(\) \{([\s\S]*?)\n  \}\n/)[1];
  assert.truthy(/const flicked = \(this\._statusFlashUntilT \|\| 0\) > nowMs;/.test(aura));
  assert.truthy(/\} else if \(flicked\) \{\s*\n\s*tint = this\._statusFlashTint;/.test(aura));
});
})();
