// The timed-effect table (src/buffs.js) and the countdown stack over the
// row under the HUD that reads it (app.js _syncStatusRow). A new timed
// effect is a row of Buffs.KINDS — the sweep below fails on a
// `save.<x>Until =` writer with no row — and the status row is the only
// place a countdown is shown.
(function () {
  const T0 = 1_700_000_000_000;
  const app = SCENE_SRC;

  test('buffs: every row names itself, inks itself and reads a real expiry', () => {
    for (const [id, k] of Object.entries(Buffs.KINDS)) {
      assert.truthy(typeof k.name === 'string' && k.name.length > 0 && k.name.length <= 11, `${id}: a short label`);
      assert.truthy(/^#[0-9a-f]{6}$/.test(k.color), `${id}: a fill colour`);
      assert.truthy(/^#[0-9a-f]{6}$/.test(k.stroke), `${id}: a stroke colour`);
      const where = ['save', 'scene', 'read'].filter(w => k[w]);
      assert.eq(where.length, 1, `${id}: exactly one expiry reader`);
    }
  });

  test('buffs: every potion, powder and daily push the player can carry is a row', () => {
    // Every writer of a save.<x>Until expiry in the scene and the tap driver
    // has a row reading that field — except the mercenary's day
    // (companions.js), a whole-day countdown nobody wants over the head.
    const writers = new Set();
    for (const src of [app, INTERACTABLES_SRC]) {
      for (const m of src.matchAll(/save\.(\w+Until)\s*=/g)) writers.add(m[1]);
    }
    // Oct 2026: there is no raw writer left — every expiry goes through
    // Buffs.extend (app.js _useTimedBuff, the eat lane, the bike rack), so
    // the sweep now holds the line at zero; a row check stays for any that
    // slips back in.
    assert.eq(writers.size, 0, `no raw potion writer: Buffs.extend is the one (${[...writers].join(', ')})`);
    const rows = new Set(Object.values(Buffs.KINDS).map(k => k.save).filter(Boolean));
    for (const f of writers) assert.truthy(rows.has(f), `${f}: a row of Buffs.KINDS reads it`);
    for (const [id, row] of Object.entries(CONSUMABLE_SPEC)) if (row.buff) assert.truthy(Buffs.KINDS[row.buff], `${id}: its buff is a row`);
    for (const f of ['_dragonUntil', '_shadowUntil', '_torchUntil']) {
      assert.truthy(Object.values(Buffs.KINDS).some(k => k.scene === f), `${f}: the in-memory powders have rows`);
    }
    assert.eq(Buffs.KINDS.compass.read({}, { pairyCompass: { until: T0 + 7 } }), T0 + 7, 'the Pairy compass reads its own timer');
  });

  test('buffs: every boon-only shrine lever is a row named by its boon word, in its light', () => {
    for (const id of Shrines.KIND_IDS) {
      const row = Shrines.SHRINE_KINDS[id], buff = Shrines.LEVERS[row.lever];
      if (row.reward) { assert.eq(row.lever, undefined, `${id}: a reward shrine pulls no lever`); continue; }
      if (buff === null) { assert.falsy(Buffs.KINDS[row.lever], `${id}: instant — the compass row shows its effect`); continue; }
      const k = Buffs.KINDS[buff];
      assert.truthy(k, `${id}: lever ${row.lever} maps to a row`);
      if (k.save || k.scene) {
        // Shield, reach and light pull a potion's timer: the potion's row
        // (reading the same field) is their countdown, not one of their own.
        assert.truthy(['shield', 'reach', 'torch'].includes(buff), `${id}: shows as the potion / torch row ${buff}`);
        continue;
      }
      assert.eq(buff, row.lever, `${id}: a boon-only lever is its own row`);
      assert.eq(k.boon, row.lever, `${id}: extend writes save.boonUntil.${row.lever}`);
      assert.eq(k.name, row.boon, `${id}: the kind's boon word`);
      assert.eq(k.color, '#' + row.light.toString(16).padStart(6, '0'), `${id}: inked in the kind's light`);
      const save = {};
      Shrines.grant(save, id, T0);
      assert.eq(Buffs.until(row.lever, save, null), T0 + row.durationMs, `${id}: reads the boon`);
    }
  });

  test('buffs: extend is the one writer and banks the remainder (owner, Oct 2026)', () => {
    const save = {}, scene = {};
    assert.truthy(Buffs.extend(save, scene, 'speed', 1000, T0));
    assert.eq(save.speedPotionUntil, T0 + 1000, 'a fresh dose runs from now');
    assert.truthy(Buffs.extend(save, scene, 'speed', 500, T0 + 100));
    assert.eq(save.speedPotionUntil, T0 + 1500, 'a second dose while one runs is added on, never thrown away');
    assert.truthy(Buffs.extend(save, scene, 'speed', 100, T0 + 5000));
    assert.eq(save.speedPotionUntil, T0 + 5100, 'an expired one runs from now again');
    assert.truthy(Buffs.extend(save, scene, 'torch', 1000, T0));
    assert.eq(scene._torchUntil, T0 + 1000, 'a scene row writes the scene');
    assert.truthy(Buffs.extend(save, scene, 'fortune', 1000, T0));
    assert.eq(save.boonUntil.fortune, T0 + 1000, 'a boon row writes save.boonUntil');
    assert.falsy(Buffs.extend(save, scene, 'compass', 1000, T0), 'a read-only row has nowhere to write');
    assert.falsy(Buffs.extend(save, scene, 'nope', 1000, T0));
    assert.eq(Buffs.laterOf(T0 + 300, 200, T0), T0 + 500, 'the rule: max(now, until) + ms');
    assert.eq(Buffs.laterOf(0, 200, T0), T0 + 200);
    const creature = { speedPotionUntil: T0 + 300 };
    assert.truthy(Buffs.extendField(creature, 'speedPotionUntil', 200, T0));
    assert.eq(creature.speedPotionUntil, T0 + 500, 'the direct-field writer banks a creature potion too');
    assert.falsy(Buffs.extendField(null, 'speedPotionUntil', 200, T0));
    assert.eq(Buffs.KINDS.treasure.read({ treasureCompass: { until: T0 + 9 } }), T0 + 9, 'the Treasure Map has a chip');
  });

  test('buffs: active() lists the running effects in table order with the time left', () => {
    const save = { speedPotionUntil: T0 + 30_000, shieldPotionUntil: T0 - 1, coffeeUntil: T0 + 90_000, boonUntil: { fortune: T0 + 5 } };
    const scene = { _torchUntil: T0 + 10 };
    const rows = Buffs.active(save, scene, T0);
    assert.eq(rows.map(r => r.id).join(','), 'torch,speed,coffee,fortune', 'running rows, expired shield dropped, table order');
    assert.eq(rows[1].remainingMs, 30_000);
    assert.eq(rows[1].name, 'Speed');
    assert.eq(Buffs.active({}, {}, T0).length, 0, 'nothing running');
    assert.eq(Buffs.active(null, null, T0).length, 0, 'no save yet');
  });

  test('buffs: the status row under the HUD is one chip per condition, then per running row', () => {
    const m = app.match(/\n  _syncStatusRow\(\) \{\n([\s\S]*?)\n  \}\n/);
    assert.truthy(m, '_syncStatusRow');
    const body = m[1];
    assert.truthy(/Object\.entries\(Conditions\.DEFINITIONS\)/.test(body), 'the conditions first, off their table');
    assert.truthy(/for \(const b of Buffs\.active\(this\.save, this\)\)/.test(body), 'then every running timed effect, off the table');
    assert.truthy(body.indexOf('Conditions.DEFINITIONS') < body.indexOf('Buffs.active'), 'statuses above buffs');
    assert.truthy(/`\$\{b\.name\} · \$\{shortDuration\(b\.remainingMs\)\}`/.test(body), 'name · shortDuration');
    assert.truthy(/if \(this\._statusRowDOM !== order\)/.test(body), 'the DOM is only rebuilt when the set or order changes');
    assert.falsy(/_bodyHold|'Here'/.test(body), 'slowing ground and contact show no chip: the row is timed effects only');
    assert.truthy(/if \(row\.hidden !== hide\) row\.hidden = hide;/.test(body), 'the per-frame tick changes visibility only when it changes');
    assert.truthy(/if \(el\._statusTimer\.textContent !== c\.time\) el\._statusTimer\.textContent = c\.time;/.test(body), 'text writes guarded');
    assert.truthy(/this\._syncStatusRow\(\);/.test(app.match(/\n  _tickConditions\(\) \{\n([\s\S]*?)\n  \}\n/)[1]), 'driven every frame from the condition tick');
    assert.truthy(/#status-row \{\n  position: fixed;\n  top: calc\(8px \+ env\(safe-area-inset-top, 0px\) \+ var\(--hud-chip-h\) \+ 6px\);/.test(app),
      'seated one chip height under the HUD row');
    assert.truthy(app.includes('body.modal-open:not(.speech-open) #status-row { visibility: hidden; }'), 'full panels hide the timers while speech bubbles keep their anchor visible');
    assert.truthy(app.includes('body.modal-open #status-row button.status-chip { pointer-events: none; }'), 'the dialog receives taps while open');
    assert.truthy(app.includes('grid-template-columns: repeat(auto-fill, minmax(36px, 1fr))'), 'icon-wide columns wrap extra chips');
    assert.truthy(app.includes('gap: 4px; padding: 0; margin: 0;'), 'the wrapper has no padding');
    assert.truthy(app.includes('z-index: 10; pointer-events: none;'), 'the overlay passes taps through above the HUD');
    assert.truthy(COMPASS_CSS_SRC.includes('body.compass-hud #status-row {top:max(92px,calc(var(--compass-map-top) + 20px));}'), 'aligned with the top direction lock');
    assert.falsy(body.includes('getBoundingClientRect'), 'objectives never move the row');
    assert.falsy(/TimerText|_tickBuffTimers|buffTimerTexts/.test(app), 'nothing is drawn over the player\'s head');
    assert.falsy(/boonRemainingMs|shrineBoon = /.test(app + Object.values(Shrines).join('')), 'the last-boon countdown is gone');
  });

  test('buffs: every chip can say what its effect does when tapped', () => {
    for (const id of Object.keys(Buffs.KINDS)) {
      const text = Buffs.describe(id);
      assert.truthy(typeof text === 'string' && text.length > 8 && !/undefined|NaN/.test(text), `buff ${id}: ${text}`);
    }
    for (const id of Object.keys(Conditions.DEFINITIONS)) {
      const text = Conditions.describe(id);
      assert.truthy(text.length > 40 && !/undefined|NaN/.test(text), `condition ${id}: ${text}`);
    }
    for (const [kind, row] of Object.entries(BossEncounters.KINDS)) assert.truthy(row.chip.effect, `boss ${kind}`);
    assert.eq(Conditions.describe('poison'), 'You lose 1 energy every 2s. An Antidote or an Elixir cures it.');
    const m = app.match(/\n  _syncStatusRow\(\) \{\n([\s\S]*?)\n  \}\n/);
    assert.truthy(/if \(c\.action\) this\[c\.action\]\?\.\(\);\s*else this\._showStatusHelp\(el\);/.test(m[1]), 'a plain chip opens its help');
    assert.truthy(/_showStatusHelp\(el\) \{[\s\S]*?kind: 'spirit'[\s\S]*?source: el/.test(app), 'in the Dragon Spirit bubble, pointing at the chip');
  });

  test('buffs: each buff and condition has a distinct atlas icon', () => {
    const used = new Set();
    for (const [id, row] of [...Object.entries(Buffs.KINDS), ...Object.entries(Conditions.DEFINITIONS)]) {
      const frame = StatusIcons.frames[row.icon];
      assert.truthy(Number.isInteger(frame), `icon for ${id}`);
      assert.truthy(frame >= 0 && frame < StatusIcons.cols * StatusIcons.height / StatusIcons.cellSize);
      assert.falsy(used.has(frame), `${id} reuses frame ${frame}`);
      used.add(frame);
    }
  });

  test('buffs: a thrown potion times its creature on the field its drinker\'s row names', () => {
    // potion_effects.js TIMERS derive from Buffs.KINDS through the consumable's
    // `buff` column, so a thrown and a drunk Speed can never disagree on where
    // the deadline lives.
    const ids = Object.keys(PotionEffects.TIMERS);
    assert.eq(ids.length, 10, 'the ten potions a creature can wear');
    for (const id of ids) {
      const buff = CONSUMABLE_SPEC[id].buff;
      assert.truthy(Buffs.KINDS[buff], `${id}: a buff row (${buff})`);
      assert.eq(PotionEffects.TIMERS[id], Buffs.KINDS[buff].save, `${id}: the row's save field`);
    }
    assert.eq(PotionEffects.TIMERS.speed_potion, 'speedPotionUntil');
  });
})();
