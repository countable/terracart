(function () {
  function fixture(run) {
    const original = { now: Date.now, cache: WorldGen.tileCache, near: WorldGen.forEachItemNear };
    let now = 100000;
    const pirates = ['pirate_grunt', 'pirate_gunner', 'pirate_captain'].map((kind, i) =>
      ({ kind, id: 'pirate_' + i, x: i, y: 0, _attackWindupUntil: 999, _moving: true }));
    const s = {
      save: { money: 60, energy: 100, caught: [] }, offers: [], messages: [],
      showOfferModal(offer) { this.offers.push(offer); },
      showMessageModal(message) { this.messages.push(message); },
      playerToWorldCell() { return { tx: 9, ty: 12 }; },
      _losePlayerCoins(n) { const lost = Math.min(this.save.money, n); this.save.money -= lost; return lost; },
    };
    WorldGen.tileCache = new Map([[WorldGen.tileKey(9, 12), { creatures: pirates }]]);
    WorldGen.forEachItemNear = (kind, tx, ty, fn) => pirates.forEach(fn);
    Date.now = () => now;
    try { run(s, pirates, value => { now = value; }); }
    finally {
      Date.now = original.now;
      WorldGen.tileCache = original.cache;
      WorldGen.forEachItemNear = original.near;
    }
  }

  test('Pirates: no unsolicited mid-walk parley toll modal; all pirates stay active enemies', () => fixture((s, pirates) => {
    Pirates.tick(s);
    assert.eq(s.offers.length, 0, 'tick never pops a mid-walk parley modal');
    assert.eq(s.messages.length, 0);
    for (const c of pirates) {
      assert.truthy(Pirates.isPirate(c), `${c.kind} is recognized as a pirate`);
      assert.falsy(Pirates.present(s, c), 'present does not hijack play with a toll modal');
      assert.truthy(Combat.isEnemy(c), `${c.kind} stays a hostile enemy`);
      assert.falsy(Combat.isPacified(c));
    }
    assert.eq(s.offers.length, 0);
    assert.eq(s.save.money, 60);
  }));

  test('Pirates: hits steal HIT_COINS coins from the player purse', () => fixture((s, pirates) => {
    assert.eq(Pirates.HIT_COINS, 5);
    assert.eq(Pirates.onHit(s, pirates[0]), 5);
    assert.eq(s.save.money, 55);
    assert.eq(Pirates.onHit(s, { kind: 'pirate_grunt', _charmUntil: Date.now() + 60000 }), 0, 'charmed pirate does not rob');
    assert.eq(s.save.money, 55);
  }));

  test('Pirates: hostile and hired pirates alternate their two cries with an eight-second cooldown', () => {
    for (const kind of ['pirate_grunt', 'pirate_gunner', 'pirate_captain', 'pirate_mercenary']) {
      fixture((s, pirates, time) => {
        const c = { kind, x: 12, y: 34 }, said = [];
        s.flashAtWorld = (line, x, y) => said.push({ line, x, y });
        assert.truthy(Pirates.say(s, c));
        assert.eq(said[0].line, 'Arr!'); assert.eq(said[0].x, 12); assert.eq(said[0].y, 34);
        assert.falsy(Pirates.say(s, c));
        time(107999); assert.falsy(Pirates.say(s, c)); assert.eq(said.length, 1);
        time(108000); assert.truthy(Pirates.say(s, c)); assert.eq(said[1].line, 'Shiver me timbers!');
        time(116000); assert.truthy(Pirates.say(s, c)); assert.eq(said[2].line, 'Arr!');
        assert.eq(Pirates.SPEECH_MS, 8000);
      });
    }
  });

  test('Pirates: other creatures stay silent and hired pirates do not rob the player', () => fixture((s) => {
    const said = []; s.flashAtWorld = line => said.push(line);
    for (const kind of ['mercenary', 'goblin', 'deer', 'npc']) {
      assert.falsy(Pirates.say(s, { kind, x: 0, y: 0 }));
    }
    assert.falsy(Pirates.say(s, null)); assert.eq(said.length, 0);
    const hired = { kind: 'pirate_mercenary', id: 'hired-pirate', x: 0, y: 0 };
    assert.falsy(Pirates.isPirate(hired)); assert.falsy(Pirates.present(s, hired));
    assert.eq(Pirates.onHit(s, hired), 0);
    assert.eq(s.offers.length, 0); assert.eq(s.save.money, 60);
    assert.truthy(Pirates.say(s, hired)); assert.eq(said[0], 'Arr!');
  }));
})();
