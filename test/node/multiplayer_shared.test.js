// multiplayer_shared.test.js — shared castle battles and published player
// health (src/multiplayer.js).
//
// What this suite is defending:
//  BATTLES
//  1. A peer's battle is adopted with the SAME start (one deadline for
//     everyone, so every save expires — and undoes its guards' deaths — at
//     the same instant); two starts merge to the earlier; the key must be a
//     real citadel's (Houses.isCitadelKey), the castle unclaimed here.
//  2. A citadel guard is shared only while this save's battle is live, and a
//     hit, kill or "dead" answer about one moves only between players whose
//     battle frames name the same start.
//  3. Each participant claims the castle in its own save when every guard
//     is down — a peer's kill counts toward clearing, never toward a ledger.
//  HEALTH
//  4. Presence frames carry e (energy fraction); a hurt peer gets the enemy
//     health bar over their head.
//  ENEMY HABITAT SCALING (pure)
//  5. Zone encounter groups scale deterministically via EnemyHabitats.scaleEncounters.

(function () {
const lift = (sig) => {
  const start = SCENE_SRC.indexOf('\n  ' + sig);
  const end = start < 0 ? -1 : SCENE_SRC.indexOf('\n  }\n', start);
  if (start < 0 || end < 0) throw new Error(`could not lift ${sig}`);
  return SCENE_SRC.slice(start + 1, end + 4);
};
const KILL = SCENE_SRC.match(/\nconst KILL_LEDGERS = \[[\s\S]*?\n\];/)[0];
const makeMethods = new Function('grantTreasureRoll', 'Quests', 'persistSave',
  'slimeCharging', 'ENEMY_HEALTH_RING_MS', 'DMG_POPUP_BEAT_MS', 'enemySplit',
  KILL + `\nreturn {\n${[
    "_damageEnemy(c, amount, source = 'player', options = {}) {",
    "resolveDefeat(victim, source = 'player') {",
    '_dropBountyCoin(victim, amount) {',
    '_checkCitadelClaims() {',
    '_claimCitadel(key) {',
    '_expireCitadelBattles(now = Date.now()) {',
  ].map(lift).join(',\n')}\n};`);

const EDGE = 1000, N = 200, CELL = EDGE / N;
const TX = 7313, TY = 4121;   // a key no other suite uses
// A real-shaped castle key (worldgen.js ownerKeys `b_<x>_<y>`) whose style
// holds a garrison, and one whose style does not.
const keyOf = (guards) => {
  for (let i = 1; i < 500; i++) {
    const key = `b_${1462600 + i}_823800`;
    if (CastleStyles.get(key).guards === guards) return key;
  }
  throw new Error('no castle key');
};
const KEY = keyOf(true), QUEST_KEY = keyOf(false);

function harness() {
  const paid = { rolls: 0, quests: 0, discoveries: 0, inv: 0, shiny: 0, pops: [], splits: 0, toasts: [], flashes: [] };
  const methods = makeMethods(
    () => { paid.rolls++; },
    { onKill: () => { paid.quests++; return false; } },
    () => {},
    () => false, 1000, 100,
    () => { paid.splits++; return null; },
  );
  const scene = Object.assign(Object.create(methods), {
    save: { money: 0, caught: [], boonUntil: {}, energy: 100 },
    depth: 0, tileEdgeM: EDGE, cellsPerTile: N, cellM: CELL,
    viewCenterX: 176, viewCenterY: 176, viewSize: 352, playerFeetNudgeY: 0,
    playerM: { x: 0, y: 0 },
    addToInv: () => { paid.inv++; },
    flash() {}, flashAtWorld() {}, flashLoot() {}, flashShiny: () => { paid.shiny++; },
    flashAtPlayer: (m) => { paid.flashes.push(m); },
    awardShinyBonus: () => { paid.shiny++; },
    _bankDiscovery: () => { paid.discoveries++; return true; },
    _popDamageNumber: (c, n) => { paid.pops.push(n); },
    _toast: (m) => { paid.toasts.push(m); },
    playerToWorldCell: () => ({ tx: TX, ty: TY }),
  });
  return { scene, paid };
}

// Any Phaser object: every method chains, so the drawing code runs headless.
function phaserStub() {
  const p = new Proxy(function () {}, {
    get(_, prop) {
      if (prop === 'anims') return { currentAnim: null };
      if (prop === 'width' || prop === 'height') return 10;
      return () => p;
    },
  });
  return p;
}

// Ahead of any clock an earlier suite left in the client's timers (lastSend, the windows —
// module state that lives on between suites; one runs on wall-clock ms).
let clock = 1e13;
// A relay that records what the client sends, welcomed as `myId` with `peers`.
function withRelay(scene, fn, { myId = 1, peers = [] } = {}) {
  const oldDocument = globalThis.document, oldWebSocket = globalThis.WebSocket;
  const sent = [], sentTimes = [];
  class FakeWebSocket {
    constructor() { this.readyState = 1; FakeWebSocket.last = this; }
    send(s) { sent.push(JSON.parse(s)); sentTimes.push(clock); }
    close() {}
  }
  globalThis.WebSocket = FakeWebSocket;
  globalThis.document = {
    visibilityState: 'visible', addEventListener() {},
    createElement() { return { style: {}, addEventListener() {} }; },
    body: { appendChild() {} },
  };
  Object.assign(scene.save, { multiplayer: true, playerName: 'Ada', playerColor: 0x9fd8ff });
  const bars = [];
  scene.add = {
    container() { return { setDepth() { return this; }, add() {}, setMask() { return this; } }; },
    graphics() { return { clear() {}, fillStyle() { return this; }, fillCircle() { return this; } }; },
    image: phaserStub, sprite: phaserStub, text: phaserStub,
  };
  scene.shadowContainer = { add() {} }; scene.worldContainer = { add() {} };
  scene._drawEnemyHealthBar = (g, cx, top, frac, alpha) => bars.push({ cx, top, frac, alpha });
  const realNow = performance.now;
  performance.now = () => clock;
  try {
    Multiplayer.start(scene);
    FakeWebSocket.last.onopen();   // the hello
    FakeWebSocket.last.onmessage({ data: JSON.stringify({ t: 'welcome', id: myId, peers }) });
    const recv = (msg) => FakeWebSocket.last.onmessage({ data: JSON.stringify(msg) });
    const of = (t) => sent.filter((m) => m.t === t);
    return fn({ sent, sentTimes, recv, of, bars });
  } finally {
    Multiplayer.stop(scene);
    performance.now = realNow;
    globalThis.document = oldDocument;
    globalThis.WebSocket = oldWebSocket;
  }
}
// Advance the test clock past every client timer and run one frame.
const flush = (scene, ms = 2500) => {
  clock += ms;
  scene._peerUprightPieces = [];
  Multiplayer.tick(scene);
};
const online = (scene, at = { x: 0, y: 0 }) => {
  Object.assign(scene, { mPerPx: 1, originPx: { x: 0, y: 0 }, startWorldM: { x: at.x, y: at.y } });
};
function withTile(fn) {
  const key = WorldGen.tileKey(TX, TY);
  const had = WorldGen.tileCache.get(key);
  const entry = { cellsPerEdge: N, tileEdgeM: EDGE, creatures: [] };
  WorldGen.tileCache.set(key, entry);
  try { return fn(entry); } finally {
    if (had) WorldGen.tileCache.set(key, had); else WorldGen.tileCache.delete(key);
  }
}
const SPOT = { x: TX * EDGE + 500, y: TY * EDGE + 500 };
const foe = (entry, over) => {
  const c = EnemySpawns.markShared(Object.assign({ kind: 'goblin', id: 'enemy_mps_1', x: SPOT.x, y: SPOT.y }, over));
  entry.creatures.push(c);
  return c;
};
// A citadel garrison of `n`, as lairs.js seats one (castle key, lair, the
// generation manifest the claim reads).
const garrison = (entry, n = 2) => {
  const ids = [];
  for (let i = 0; i < n; i++) {
    ids.push(foe(entry, { id: `lair_${TX}_${TY}_40_40_${i}`, castle: KEY, lair: `${TX}_${TY}_40_40`,
      x: SPOT.x + i * CELL, y: SPOT.y }).id);
  }
  entry._citadelGuards = new Map([[KEY, ids]]);
  return entry.creatures.filter((c) => c.castle === KEY);
};
const peer = (id, x, y, over = {}) => ({ id, name: `P${id}`, color: 0xffd28a, x, y, fx: 0, fy: 1, m: 0, d: 0, e: 1, ...over });

// ── battles ────────────────────────────────────────────────────────────────
test('shared battles: castle keys — only a real citadel footprint key is a battle on the wire', () => {
  assert.truthy(Houses.isCitadelKey(KEY));
  assert.falsy(Houses.isCitadelKey(QUEST_KEY), 'a quest castle holds no garrison');
  assert.falsy(Houses.isCitadelKey('citadel'), 'a variant id is not a footprint key');
  assert.falsy(Houses.isCitadelKey('b_1_2_3'));
  assert.falsy(Houses.isCitadelKey(42));
  // The relay's regexes are the client's.
  assert.truthy(RELAY_SRC.includes(`const CASTLE_KEY_RE = /${Houses.CASTLE_KEY_RE.source}/;`), 'server/index.js CASTLE_KEY_RE mirrors Houses');
  assert.truthy(RELAY_SRC.includes(`const ENEMY_ID_RE = /${EnemySpawns.SHARED_ID_RE.source}/;`), 'and ENEMY_ID_RE mirrors SHARED_ID_RE');
});

test('shared battles: adopt with the same start, merge to the earlier, expire together', () => {
  const T = Date.now() - 60000;
  const a = {}, b = {}, c = {};
  assert.truthy(Houses.startCitadelBattle(a, KEY, T));
  assert.eq(Houses.adoptCitadelBattle(b, KEY, T), 'adopted');
  assert.eq(b.citadelBattles[KEY].startedAt, T, 'the same start, never a fresh one');
  assert.eq(Houses.adoptCitadelBattle(b, KEY, T), false, 'the same start again changes nothing');
  // A later start is kept out; an earlier one wins.
  assert.eq(Houses.adoptCitadelBattle(c, KEY, T + 30000), 'adopted');
  assert.eq(Houses.adoptCitadelBattle(c, KEY, T + 40000), false);
  assert.eq(c.citadelBattles[KEY].startedAt, T + 30000);
  assert.eq(Houses.adoptCitadelBattle(c, KEY, T), 'earlier');
  assert.eq(c.citadelBattles[KEY].startedAt, T, 'merged to the earlier — whichever arrived first');
  // One deadline: all three are live a millisecond before it and over at it.
  const end = T + Houses.CITADEL_BATTLE_MS;
  for (const s of [a, b, c]) {
    s.citadelBattles[KEY].guardIds = ['g'];
    assert.truthy(Houses.citadelBattleActive(s, KEY, end - 1));
    assert.falsy(Houses.citadelBattleActive(s, KEY, end));
  }
  for (const s of [a, b, c]) {
    assert.eq(Houses.expireCitadelBattles(s, end - 1).length, 0);
    assert.eq(Houses.expireCitadelBattles(s, end).map((x) => x.key).join(), KEY, 'every save undoes it at the same instant');
  }
});

test('shared battles: refused — a claimed castle, a quest castle, a spent battle, a start from the future', () => {
  const now = Date.now();
  const claimed = { claimedCastles: { [KEY]: 0 } };
  assert.eq(Houses.adoptCitadelBattle(claimed, KEY, now - 1000, now), false, 'claimed here: no battle');
  assert.eq(Houses.adoptCitadelBattle({}, QUEST_KEY, now - 1000, now), false);
  assert.eq(Houses.adoptCitadelBattle({}, 'citadel', now - 1000, now), false);
  assert.eq(Houses.adoptCitadelBattle({}, KEY, now - Houses.CITADEL_BATTLE_MS, now), false, 'already over');
  assert.eq(Houses.adoptCitadelBattle({}, KEY, now + Houses.CITADEL_BATTLE_SKEW_MS + 1, now), false, 'past any clock drift');
  assert.eq(Houses.adoptCitadelBattle({}, KEY, now + 1000, now), 'adopted', 'a little drift is fine');
  assert.eq(Houses.adoptCitadelBattle({}, KEY, 1.5, now), false);
});

test('shared battles: a received battle is adopted, re-announced with the same start, and toasted', () => {
  withTile(() => {
    const { scene, paid } = harness();
    online(scene);
    withRelay(scene, ({ recv, of }) => {
      const T = Date.now() - 5000;
      recv({ t: 'battle', id: 2, key: KEY, startedAt: T, d: 0 });
      assert.eq(scene.save.citadelBattles[KEY].startedAt, T);
      assert.eq(scene._lastLairT, -Infinity, 'the garrison wakes on the next pass');
      assert.eq(paid.toasts.length, 1);
      assert.includes(paid.toasts[0], 'P2');
      assert.includes(paid.toasts[0], CastleStyles.get(KEY).name);
      flush(scene);
      assert.eq(of('battle').length, 1, 'joining says which start this save holds');
      assert.eq(of('battle')[0].startedAt, T); assert.eq(of('battle')[0].key, KEY); assert.eq(of('battle')[0].d, 0);
      flush(scene, 1000);
      assert.eq(of('battle').length, 1, 'quiet between beats');
      flush(scene, Multiplayer.BATTLE_MS);
      assert.eq(of('battle').length, 2, 'every BATTLE_MS while it runs, so a late arrival joins');
      // A later start heard is answered with ours (once a reply slot opens).
      recv({ t: 'battle', id: 3, key: KEY, startedAt: T + 2000, d: 0 });
      assert.eq(scene.save.citadelBattles[KEY].startedAt, T, 'ours is earlier: kept');
      flush(scene, Multiplayer.BATTLE_REPLY_MS);
      assert.eq(of('battle').length, 3, 'answered');
      assert.eq(of('battle')[2].startedAt, T);
      // Malformed or foreign: ignored.
      recv({ t: 'battle', id: 3, key: 'citadel', startedAt: T, d: 0 });
      recv({ t: 'battle', id: 3, key: QUEST_KEY, startedAt: T, d: 0 });
      recv({ t: 'battle', id: 3, key: KEY, startedAt: T, d: 2 });
      assert.eq(Object.keys(scene.save.citadelBattles).join(), KEY);
      // A claimed castle stops announcing.
      Houses.claimCastle(scene.save, { castle: KEY });
      flush(scene, Multiplayer.BATTLE_MS);
      assert.eq(of('battle').length, 3);
    }, { peers: [peer(2, 0, 0)] });
  });
});

test('shared battles: our own battle goes out at once, with its start', () => {
  withTile(() => {
    const { scene } = harness();
    online(scene);
    withRelay(scene, ({ of }) => {
      flush(scene);
      assert.eq(of('battle').length, 0, 'no battle, nothing sent');
      assert.truthy(Houses.startCitadelBattle(scene.save, KEY));
      flush(scene, 16);
      assert.eq(of('battle').length, 1);
      assert.eq(of('battle')[0].startedAt, scene.save.citadelBattles[KEY].startedAt);
      // Not from a cave: citadels stand on the surface.
      scene.depth = 1;
      flush(scene, Multiplayer.BATTLE_MS);
      assert.eq(of('battle').length, 1);
    });
  });
});

test('shared battles: a citadel guard is shared only while this save\'s battle is live', () => {
  withTile((entry) => {
    const [g] = garrison(entry, 1);
    const save = {};
    assert.falsy(EnemySpawns.isSharedId(g), 'no save: never');
    assert.falsy(EnemySpawns.isSharedId(g, save), 'no battle: never');
    Houses.startCitadelBattle(save, KEY);
    assert.truthy(EnemySpawns.isSharedId(g, save), 'live battle: shared');
    save.citadelBattles[KEY].startedAt = Date.now() - Houses.CITADEL_BATTLE_MS;
    assert.falsy(EnemySpawns.isSharedId(g, save), 'spent battle: never');
    const plain = foe(entry, { id: 'enemy_mps_plain' });
    assert.truthy(EnemySpawns.isSharedId(plain, save), 'an ordinary foe is unaffected');
  });
});

test('shared battles: guard hits land only from a peer in the same battle', () => {
  withTile((entry) => {
    const { scene } = harness();
    online(scene);
    withRelay(scene, ({ recv, of }) => {
      const [g] = garrison(entry, 1);
      const max = Combat.maxHp(g);
      recv({ t: 'hit', id: 2, eid: g.id, f: 0.3, left: 0.7, d: 0 });
      assert.eq(Combat.hp(g), max, 'no battle here: not shared');
      const T = Date.now() - 1000;
      recv({ t: 'battle', id: 2, key: KEY, startedAt: T, d: 0 });
      recv({ t: 'hit', id: 2, eid: g.id, f: 0.3, left: 0.7, d: 0 });
      assert.inRange(Combat.hp(g) - max * 0.7, -1e-6, 1e-6, 'same battle: lands');
      recv({ t: 'hit', id: 3, eid: g.id, f: 0.3, left: 0.4, d: 0 });
      assert.inRange(Combat.hp(g) - max * 0.7, -1e-6, 1e-6, 'a peer we have no battle frame from: dropped');
      recv({ t: 'battle', id: 3, key: KEY, startedAt: T + 1000, d: 0 });
      recv({ t: 'hit', id: 3, eid: g.id, f: 0.3, left: 0.4, d: 0 });
      assert.inRange(Combat.hp(g) - max * 0.7, -1e-6, 1e-6, 'a different start: dropped until it merges');
      recv({ t: 'battle', id: 3, key: KEY, startedAt: T, d: 0 });
      recv({ t: 'hit', id: 3, eid: g.id, f: 0.3, left: 0.4, d: 0 });
      assert.inRange(Combat.hp(g) - max * 0.4, -1e-6, 1e-6, 'merged: lands');
      // Our own blows on a guard are sent while the battle runs …
      scene._damageEnemy(g, max * 0.1, 'player', { exact: true });
      flush(scene, Multiplayer.HIT_FLUSH_MS * 2);
      assert.eq(of('hit').length, 1);
      // … and after it, not.
      scene.save.citadelBattles[KEY].startedAt = Date.now() - Houses.CITADEL_BATTLE_MS - 1;
      scene._damageEnemy(g, 1, 'player', { exact: true });
      flush(scene, Multiplayer.HIT_FLUSH_MS * 2);
      assert.eq(of('hit').length, 1, 'a spent battle\'s guard is not shared');
      recv({ t: 'hit', id: 2, eid: g.id, f: 0.1, left: 0.2, d: 0, k: 1 });
      assert.falsy(scene.save.caught.includes(g.id), 'nor killed by a peer after it');
    });
  });
});

test('shared battles: "dead" for a guard is answered and taken only within the same battle', () => {
  withTile((entry) => {
    const { scene } = harness();
    online(scene);
    withRelay(scene, ({ recv, of }) => {
      const [g, h] = garrison(entry, 2);
      const T = Date.now() - 1000;
      Houses.startCitadelBattle(scene.save, KEY, T);
      scene.save.citadelBattles[KEY].guardIds = [g.id, h.id];
      scene.save.caught.push(g.id);
      recv({ t: 'battle', id: 2, key: KEY, startedAt: T, d: 0 });
      recv({ t: 'battle', id: 3, key: KEY, startedAt: T + 500, d: 0 });
      recv({ t: 'seen', id: 3, ids: [g.id], d: 0 });
      flush(scene);
      assert.eq(of('dead').length, 0, 'an asker in another battle is not told');
      recv({ t: 'seen', id: 2, ids: [g.id], d: 0 });
      flush(scene);
      assert.eq(of('dead').length, 1, 'an asker in the same battle is');
      assert.eq(of('dead')[0].ids.join(), g.id);
      // The asking end: a dead guard is taken only from the same battle.
      recv({ t: 'dead', id: 3, ids: [h.id], d: 0 });
      assert.falsy(scene.save.caught.includes(h.id), 'from another battle (or a claimed castle): refused');
      recv({ t: 'dead', id: 2, ids: [h.id], d: 0 });
      assert.includes(scene.save.caught, h.id);
    });
  });
});

test('shared battles: each participant claims in its own save when every guard is down — a peer kill clears, pays no ledger', () => {
  withTile((entry) => {
    const { scene, paid } = harness();
    online(scene);
    withRelay(scene, ({ recv }) => {
      const [g, h] = garrison(entry, 2);
      const T = Date.now() - 1000;
      recv({ t: 'battle', id: 2, key: KEY, startedAt: T, d: 0 });
      scene.save.citadelBattles[KEY].guardIds = [g.id, h.id];
      // Our own kill of the first …
      scene._damageEnemy(g, Combat.maxHp(g) * 2, 'player', { exact: true });
      assert.includes(scene.save.caught, g.id);
      assert.falsy(Houses.isCastleClaimed(scene.save, { castle: KEY }), 'one still stands');
      const quests = paid.quests;
      // … and the peer's kill of the last.
      recv({ t: 'hit', id: 2, eid: h.id, f: 0, left: 0, d: 0, k: 1 });
      assert.includes(scene.save.caught, h.id);
      assert.truthy(Houses.isCastleClaimed(scene.save, { castle: KEY }), 'claimed here too');
      assert.includes(paid.flashes, 'The citadel is yours.');
      assert.eq(paid.quests, quests, 'no ledger hears of the peer\'s kill');
      assert.falsy(Macros.slainByPlayer(scene.save, h.id, Combat.PEER_SOURCE));
      // Claimed: the battle ends without undoing the deaths, as for a solo claim.
      scene._expireCitadelBattles(T + Houses.CITADEL_BATTLE_MS + 1);
      assert.falsy(scene.save.citadelBattles[KEY]);
      assert.includes(scene.save.caught, h.id);
    });
  });
});

test('shared battles: expiry undoes peer-killed guards with the rest, at the shared deadline', () => {
  withTile((entry) => {
    const { scene } = harness();
    online(scene);
    withRelay(scene, ({ recv }) => {
      const [g, h] = garrison(entry, 2);
      const T = Date.now() - 1000;
      recv({ t: 'battle', id: 2, key: KEY, startedAt: T, d: 0 });
      scene.save.citadelBattles[KEY].guardIds = [g.id, h.id];
      recv({ t: 'hit', id: 2, eid: g.id, f: 0, left: 0, d: 0, k: 1 });
      assert.includes(scene.save.caught, g.id);
      scene._expireCitadelBattles(T + Houses.CITADEL_BATTLE_MS - 1);
      assert.includes(scene.save.caught, g.id, 'still live');
      scene._expireCitadelBattles(T + Houses.CITADEL_BATTLE_MS);
      assert.falsy(scene.save.caught.includes(g.id), 'undone at the deadline every participant shares');
      assert.falsy(scene.save.citadelBattles[KEY]);
    });
  });
});

// ── presence cadence ───────────────────────────────────────────────────────
test('presence: a still player sends only the 15 s heartbeat, and compass tremor is not news', () => {
  withTile(() => {
    const { scene } = harness();
    online(scene);
    withRelay(scene, ({ of }) => {
      scene.facing = { x: 0, y: 1 };
      flush(scene, 16000);
      const base = of('p').length;
      for (let i = 0; i < 20; i++) {            // a hand's tremor: a few degrees either way
        const a = (i % 2 ? 4 : -4) * Math.PI / 180;
        scene.facing = { x: Math.sin(a), y: Math.cos(a) };
        flush(scene, 300);
      }
      assert.eq(of('p').length, base, 'six seconds of tremor inside the heartbeat sends nothing');
      scene.facing = { x: 1, y: 0 };            // a real turn
      flush(scene, 300);
      assert.eq(of('p').length, base + 1, 'a quarter turn is sent at once');
      assert.eq(of('p')[base].fx, 1);
      flush(scene, 9000);
      assert.eq(of('p').length, base + 1, 'the old 5 s beat is gone');
      flush(scene, 7000);
      assert.eq(of('p').length, base + 2, 'the heartbeat still arrives inside the stale window');
    });
  });
});

// ── published health ───────────────────────────────────────────────────────
test('health: presence frames carry the energy fraction and resend on change', () => {
  withTile(() => {
    const { scene } = harness();
    online(scene);
    withRelay(scene, ({ of }) => {
      const max = Energy.maxEnergy(scene.save);
      scene.save.energy = max;
      flush(scene, 16000);  // past the heartbeat: a frame goes out whatever the last one was
      const p = of('p');
      assert.eq(p[p.length - 1].e, 1);
      const before = of('p').length;
      scene.save.energy = Math.round(max * 0.37);
      flush(scene, 200);
      assert.eq(of('p').length, before + 1, 'a change in health is a change in the frame');
      assert.inRange(of('p')[before].e - Math.round(max * 0.37) / max, -0.006, 0.006);
      scene.save.energy = 0;
      flush(scene, 200);
      const last = of('p')[of('p').length - 1];
      assert.eq(last.e, 0);
      // The hello carries them too (a reconnect re-sends the whole state).
      assert.eq(typeof of('hello')[0].e, 'number');
    });
  });
});

test('health: a hurt peer wears the enemy health bar over the head; a whole one shows none', () => {
  withTile(() => {
    const { scene } = harness();
    online(scene);
    withRelay(scene, ({ bars, recv }) => {
      flush(scene, 16);
      assert.eq(bars.length, 0, 'full health: no bar');
      recv({ t: 'p', id: 2, x: 30, y: 0, fx: 0, fy: 1, m: 0, d: 0, e: 0.4 });
      flush(scene, 16);
      assert.eq(bars.length, 1, 'hurt: one bar');
      assert.inRange(bars[0].frac - 0.4, -1e-9, 1e-9);
      // Centred on the peer, just under the name tag (23 px over the feet).
      const s = worldMetersToScreen(scene, 30, 0);
      assert.inRange(bars[0].cx - Math.round(s.x), -2, 2);
      assert.lt(bars[0].top, s.y, 'above the feet');
      recv({ t: 'p', id: 2, x: 30, y: 0, fx: 0, fy: 1, m: 0, d: 0, e: 1 });
      flush(scene, 16);
      assert.eq(bars.length, 1, 'healed: gone');
      // An old client's frame (no e) reads as full health.
      recv({ t: 'p', id: 2, x: 30, y: 0, fx: 0, fy: 1, m: 0, d: 0 });
      flush(scene, 16);
      assert.eq(bars.length, 1);
    }, { peers: [peer(2, 30, 0)] });
  });
});

// ── a party's bigger groups ────────────────────────────────────────────────
// The zone encounter fixture enemy_habitats.test.js uses: an orchard park.
const PN = 64, PEDGE = PN * 7;
const orchard = () => ({ cellsPerEdge: PN, tileEdgeM: PEDGE,
  grid: new Array(PN * PN).fill(WorldGen.T.PARK), objects: [],
  zone: { coverage: new Uint8Array(PN * PN).fill(1), anchors: [{ variant: 'orchard' }] } });
const sig = (cs) => cs.map((c) => `${c.id}:${c.kind}:${c.x},${c.y}:${!!c.shiny}`).sort().join('|');
// A built tile: its creatures, as the spawn pass keeps them.
function built(tx = 0, ty = 0) {
  const e = orchard();
  e.creatures = WorldGen.runSteps(HabitatSpawns.populationSteps({ tileEdgeM: e.tileEdgeM, save: {} }, e, tx, ty,
    { ownerType: 'zone', category: 'enemy', spawnOpts: { ...WorldGen.spawnOptsOf(e), occupied: new Set() } }));
  e._spawned = true;
  return e;
}

test('party groups: one player changes nothing — the world is the single-player world', () => {
  const e = built(), before = sig(e.creatures);
  assert.gt(EnemyHabitats.groupsOf(e).length, 0, 'the fixture has groups');
  const r = EnemyHabitats.scaleEncounters(e, 1, new Set());
  assert.eq(r.added.length + r.upgraded.length, 0);
  assert.eq(sig(e.creatures), before);
  assert.eq(sig(e.creatures), sig(built().creatures), 'recording groups changes no draw');
  for (const id of ['a', 'b', 'zone_encounter_0_0_8_8']) for (const c of [1, 2, 3, 5]) {
    assert.eq(EnemyHabitats.partySize(id, c, 1, 'goblin'), c);
  }
});

test('party groups: groups of two and three grow by half per extra player, fractions rounded off the group id', () => {
  const ids = Array.from({ length: 400 }, (_, i) => `zone_encounter_9_9_${i}_0`);
  for (const id of ids) {
    assert.eq(EnemyHabitats.partySize(id, 2, 2), 3);
    assert.eq(EnemyHabitats.partySize(id, 2, 3), 4);
    assert.eq(EnemyHabitats.partySize(id, 3, 3), 6);
    assert.eq(EnemyHabitats.partySize(id, 3, 2), EnemyHabitats.partySize(id, 3, 2), 'deterministic');
    assert.includes([4, 5], EnemyHabitats.partySize(id, 3, 2));
    assert.eq(EnemyHabitats.partySize(id, 3, 2) === 5, EnemyHabitats.unit(`${id}:mp:2`) < 0.5, 'the rounding draw');
  }
  const up = ids.filter((id) => EnemyHabitats.partySize(id, 3, 2) === 5).length / ids.length;
  assert.inRange(up, 0.4, 0.6, 'a half rounds up about half the time');
});

test('party groups: a single becomes an elite or gains a member, about evenly, the same on every device', () => {
  const ids = Array.from({ length: 600 }, (_, i) => `zone_encounter_3_4_${i}_8`);
  let elite = 0;
  for (const id of ids) {
    const a = EnemyHabitats.singleDraws(id, 'goblin', 2), b = EnemyHabitats.singleDraws(id, 'goblin', 2);
    assert.eq(JSON.stringify(a), JSON.stringify(b), 'two devices draw alike');
    assert.eq(Number(a.elite) + a.extras, 1, 'one extra player: one upgrade or one member');
    if (a.elite) elite++;
    // Three players: at most one upgrade — an elite already drawn adds a member instead.
    const c = EnemyHabitats.singleDraws(id, 'goblin', 3);
    assert.eq(Number(c.elite) + c.extras, 2);
    assert.eq(EnemyHabitats.partySize(id, 1, 3, 'goblin'), 1 + c.extras);
  }
  assert.inRange(elite / ids.length, 0.42, 0.58);
  // A kind that cannot be an elite always gains a member.
  const ineligible = EnemyRoster.ROWS.find((r) => r.eliteEligible === false && Combat.isEnemyKind(r.id));
  if (ineligible) for (const id of ids.slice(0, 50)) assert.eq(EnemyHabitats.singleDraws(id, ineligible.id, 2).elite, false);
});

test('party groups: extras continue the numbering, seat the same on two devices, are shared, and stay dead', () => {
  const a = built(), b = built(), c = built();
  const groups = EnemyHabitats.groupsOf(a);
  // Device A sees three players at once; device B two and then three.
  const ra = EnemyHabitats.scaleEncounters(a, 3, new Set());
  const rb2 = EnemyHabitats.scaleEncounters(b, 2, new Set());
  const rb3 = EnemyHabitats.scaleEncounters(b, 3, new Set());
  assert.gt(ra.added.length, 0);
  assert.eq(sig(ra.added), sig([...rb2.added, ...rb3.added]), 'the same extras, whatever the path to three');
  assert.eq(sig(ra.upgraded), sig([...rb2.upgraded, ...rb3.upgraded]), 'and the same elites');
  const base = new Set(a.creatures.filter((x) => !ra.added.includes(x)).map((x) => `${x.x},${x.y}`));
  for (const x of ra.added) {
    const g = groups.find((r) => x.id.startsWith(r.id + '_'));
    assert.truthy(g, `${x.id} belongs to a group`);
    assert.gte(Number(x.id.slice(g.id.length + 1)), g.count, 'numbered after the base members');
    assert.truthy(EnemySpawns.isSharedId(x), 'world-shared');
    assert.falsy(base.has(`${x.x},${x.y}`), 'never on a generated seat');
    assert.truthy(x._surfaceSpawn, 'a surface foe like its group');
  }
  for (const g of groups) {
    const want = EnemyHabitats.partySize(g.id, g.count, 3, g.baseKind) - g.count;
    const got = ra.added.filter((x) => x.id.startsWith(g.id + '_')).length;
    assert.lte(got, want, `${g.id}: no more than the rule asks (fewer only where no seat is left)`);
  }
  // A defeated extra stays dead; the rest keep their seats.
  const dead = ra.added[0].id;
  const rc = EnemyHabitats.scaleEncounters(c, 3, new Set([dead]));
  assert.eq(sig(rc.added), sig(ra.added.filter((x) => x.id !== dead)));
});

test('party groups: sticky upward — a friend stepping away leaves the extras, a return adds nothing twice', () => {
  const e = built();
  const first = EnemyHabitats.scaleEncounters(e, 2, new Set());
  assert.gt(first.added.length + first.upgraded.length, 0);
  assert.eq(EnemyHabitats.scaleEncounters(e, 1, new Set()).added.length, 0, 'never shrinks');
  assert.eq(EnemyHabitats.scaleEncounters(e, 2, new Set()).added.length, 0, 'never repeats');
  assert.gt(EnemyHabitats.scaleEncounters(e, 3, new Set()).added.length, 0, 'grows again for a third');
  // A rebuilt tile is a new entry: it starts again from the single-player world.
  assert.eq(EnemyHabitats.groupsOf(built()).every((g) => g.players === 1), true);
});

test('party groups: an upgraded single is the world\'s elite — shiny, its rank roll, its wounds kept as a share', () => {
  let found = 0;
  for (let tx = 0; tx < 12 && found < 3; tx++) {
    const e = built(tx, 0);
    const r = EnemyHabitats.scaleEncounters(e, 2, new Set());
    for (const c of r.upgraded) {
      found++;
      assert.truthy(Combat.isElite(c));
      assert.eq(c.eliteRank ?? null, Combat.rollEliteRank(c.kind, c.id) ?? null);
      assert.eq(c.id.endsWith('_0'), true, 'the group\'s own member');
    }
  }
  assert.gt(found, 0, 'the fixture rolls at least one upgrade');
  const wounded = { kind: 'goblin', id: 'zone_encounter_w_0', _hp: 24 };
  const half = wounded._hp / Combat.maxHp(wounded);
  const e = { creatures: [wounded] };
  // Through a group record, as scaleEncounters does it.
  const id = Array.from({ length: 200 }, (_, i) => `zone_encounter_w${i}`)
    .find((g) => EnemyHabitats.singleDraws(g, 'goblin', 2).elite);
  wounded.id = `${id}_0`;
  EnemyHabitats.groupsOf(e).push({ id, count: 1, baseKind: 'goblin', players: 1, extras: 0, elite: false,
    seated: new Set(), extra: () => null });
  const r = EnemyHabitats.scaleEncounters(e, 2, new Set());
  assert.eq(r.upgraded[0], wounded);
  assert.inRange(wounded._hp / Combat.maxHp(wounded) - half, -0.02, 0.02, 'the same share of a bigger pool');
});

test('multiplayer castle deferral: a queued old battle kill cannot defeat a new battle guard', () => {
  withTile(entry => {
    const { scene } = harness(); online(scene);
    const startedAt = Date.now() - 2000;
    withRelay(scene, ({ recv }) => {
      recv({ t: 'battle', id: 2, key: KEY, startedAt, d: 0 });
      recv({ t: 'hit', id: 2, eid: 'enemy_mp_old_battle', f: 0, k: 1, d: 0 });
      // Restart both participants before this device loads the guard.
      scene.save.citadelBattles[KEY].startedAt = startedAt + 1000;
      recv({ t: 'battle', id: 2, key: KEY, startedAt: startedAt + 1000, d: 0 });
      const c = foe(entry, { id: 'enemy_mp_old_battle', castle: KEY });
      flush(scene);
      assert.eq(Combat.hpFraction(c), 1);
      assert.falsy(scene.save.caught.includes(c.id));
    });
  });
});

test('multiplayer traffic: hits, scans, deaths and battles share one rolling enemy budget', () => {
  withTile(entry => {
    const { scene } = harness(); online(scene, SPOT);
    const startedAt = Date.now();
    scene.save.citadelBattles = {};
    for (let i = 1; i < 200 && Object.keys(scene.save.citadelBattles).length < 24; i++) {
      const key = `b_${1462600 + i}_823800`;
      if (CastleStyles.get(key).guards) scene.save.citadelBattles[key] = { startedAt, guardIds: [] };
    }
    withRelay(scene, ({ sent, sentTimes, of, recv }) => {
      for (let i = 0; i < 24; i++) scene.resolveDefeat(foe(entry, { id: `enemy_mp_mixed_${i}` }), 'player');
      foe(entry, { id: 'enemy_mp_alive_seen' });
      recv({ t: 'seen', id: 2, ids: ['enemy_mp_mixed_0'], d: 0 });
      Multiplayer.tick(scene);
      const enemy = () => sent.filter(m => ['hit', 'seen', 'dead', 'battle'].includes(m.t));
      assert.lte(enemy().length, 20, 'hit and battle timers share one cap');
      const first = enemy().length;
      clock += 999;
      Multiplayer.tick(scene);
      assert.eq(enemy().length, first, 'a different timer cannot bypass the rolling cap');
      flush(scene, 1);
      assert.lte(enemy().length - first, 20);
      flush(scene, 1000); flush(scene, 1000);
      assert.eq(of('hit').length, 24, 'every queued kill is sent');
      assert.eq(new Set(of('battle').map(m => m.key)).size, 24, 'every pending battle is sent');
      for (const type of ['hit', 'seen', 'dead', 'battle']) assert.gt(of(type).length, 0, `${type} is exercised`);
      const times = sentTimes.filter((_, i) => ['hit', 'seen', 'dead', 'battle'].includes(sent[i].t));
      for (const at of times) assert.lte(times.filter(t => t >= at && t < at + 1000).length, 20, 'every rolling second fits');
    }, { peers: [peer(2, SPOT.x + 20, SPOT.y)] });
  });
});

})();
