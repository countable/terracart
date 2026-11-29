// Multiplayer presence — other players on the map, location pings, shared
// damage to the enemies nearby players fight, and shared castle/boss fights.
//
// A thin client for server/index.js (the relay). Nothing here touches the
// save except playerName / playerColor, through resolveDefeat a foe a peer
// killed, and a castle/boss fight a peer started: each player keeps their own
// resources and progress, the relay only fans out "where I am", "I hit that
// enemy", and "my battle/boss is on" frames, and the only things another
// player can put on YOUR screen are their farmer (with a health bar while
// hurt), a ping, and the blows they land on the enemies you both see.
//
// Shared hits work because enemies are deterministic too: the same id on the
// same seat for everyone (Combat.maxHp is the same pool on every client up to
// a thrown potion, which is why a hit travels as a FRACTION of max HP). Each
// client runs its own enemy AI. Own-side damage is batched per enemy. A local
// kill is announced with `k: 1`, which kills every receiver's copy whatever HP
// it shows. A received hit lands as source Combat.PEER_SOURCE: shown like any
// blow, never sent on, and its kill pays loot only on an assist (assisted).
// Only a world-shared creature takes part (EnemySpawns.isSharedId). A player
// who missed a death learns it: each loaded shared enemy is periodically
// announced in a `seen` frame, and a peer whose save holds it dead answers
// `dead` to everyone near.
//
// CASTLE BATTLES are shared too: a citadel battle (Houses.startCitadelBattle)
// is announced in a `battle` frame on start and every BATTLE_MS while it runs;
// a nearby player with no battle there ADOPTS it with the same start
// (Houses.adoptCitadelBattle — two starts merge to the earlier), so everyone
// in it shares one deadline and expires together.
//
// BOSS FIGHTS are shared too (BossEncounters, scene_boss.js): the player who
// raised a serpent sends its head pose in a `boss` frame every feedMs while
// the fight runs. A nearby player ADOPTS it (scene._adoptSerpent) and their
// copy follows the feed; its coils are shared enemies while the fight is live.
//
// Exports as global: Multiplayer
//   start(scene) / stop(scene) / tick(scene) / consumeTap(scene, sx, sy)
//   ping(scene, wmx, wmy) / setName(scene, name) / setColor(scene, color)
//   reportHit / reportKill / applyHit / assisted / onBattle / onBoss / flushBosses
//   cleanName / pickColor / toWorldPx / fromWorldPx / describeAt / edgeDot

const Multiplayer = (function () {
  // Where the relay lives. A page served from localhost talks to a local
  // `node server/index.js`; anything else (the GitHub Pages build) uses the
  // Vultr box behind Caddy's auto-TLS — see server/deploy/README.md.
  // Override with window.MP_SERVER_URL (set in index.html) for testing.
  const DEFAULT_URL = 'wss://155-138-151-254.sslip.io';   // server/deploy/create_instance.sh output
  const SEND_HZ = 8;             // position frames per second while moving
  // Resend even when nothing changed, so peers don't go stale. 15 s lets a
  // phone's cellular radio idle; PEER_STALE_MS keeps two beats of margin.
  const HEARTBEAT_MS = 15000;
  const PEER_STALE_MS = 35000;   // drop a peer we haven't heard from (out of range / gone)
  const FACING_SEND_DOT = Math.cos(20 * Math.PI / 180);
  const PING_TTL_MS = 300000;    // how long a ping marker stays on the map (5 min)
  const PING_ARROW_MAX_M = 300;  // an off-screen ping within this many metres gets an edge arrow
  const PING_ARROW_INSET = 14;   // how far inside the view edge the arrow sits
  const PEER_NEAR_M = 300;       // a peer within this many metres is "near"
  const PEER_DOT_INSET = 5;      // dot centre this far inside the view edge — its outline clears the mask
  const PEER_DOT_R = 3;          // dot radius, px
  const RECONNECT_MIN_MS = 2000, RECONNECT_MAX_MS = 30000;
  const NAME_MAX = 16;
  // Shared hits: damage to one enemy is summed and sent at most every
  // HIT_FLUSH_MS, ≤ HIT_MAX_PER_S frames a second in all. Kills take priority.
  const HIT_FLUSH_MS = 250;
  const HIT_MAX_PER_S = 12;
  const ENEMY_MAX_PER_S = 20;
  const HIT_F_MIN = 1e-4;        // the wire's resolution: f is rounded to 4 places
  // Seen / dead: shared enemies are announced at most once a SEEN_MS,
  // ≤ SEEN_MAX_IDS ids a frame; a knower answers after jitter unless another
  // peer answered within DEAD_HEARD_MS.
  const SEEN_MS = 1000;
  const SEEN_RETRY_MS = 10000;
  const RECEIVED_HIT_TTL_MS = 30000, RECEIVED_DEAD_TTL_MS = 300000;
  const RECEIVED_MAX = 512;
  const SEEN_MAX_IDS = 32;
  const DEAD_JITTER_MIN_MS = 100, DEAD_JITTER_MAX_MS = 600;
  const DEAD_HEARD_MS = 2000;
  // Battles: an active citadel battle is re-announced every BATTLE_MS; an
  // adoption or a later start heard is answered after BATTLE_REPLY_MS at most.
  const BATTLE_MS = 5000;
  const BATTLE_REPLY_MS = 1000;
  // A boss fight's key on the wire (scene_boss.js `serpent_<start ms>`;
  // mirrored in server/index.js BOSS_KEY_RE).
  const BOSS_KEY_RE = /^serpent_\d{1,16}$/;
  // Light tints so the farmer's art stays readable.
  const COLORS = [0xffd28a, 0x9fd8ff, 0xb8ffb0, 0xffb3e6, 0xe0c3ff, 0xfff59f, 0xffb38a, 0x9ff5e6, 0xd0d0d0, 0xc8ff8a];

  // ── pure helpers (mirrored in server/index.js; keep the two in step) ─────
  function cleanName(raw) {
    if (typeof raw !== 'string') return '';
    // Clamp by code point, not UTF-16 unit, so a trailing emoji isn't split.
    return Array.from(raw.replace(/[^\P{C}]/gu, '').replace(/\s+/g, ' ').trim()).slice(0, NAME_MAX).join('');
  }
  function pickColor(rng = Math.random) {
    return COLORS[Math.floor(rng() * COLORS.length) % COLORS.length];
  }
  // Absolute z=14 world px of the local player (what goes on the wire).
  function toWorldPx(scene) {
    const p = playerWorldM(scene);
    return { x: p.x / scene.mPerPx, y: p.y / scene.mPerPx };
  }
  // Wire px → absolute world metres in THIS save's frame (worldMetersToScreen's input).
  function fromWorldPx(scene, px, py) {
    return { x: px * scene.mPerPx, y: py * scene.mPerPx };
  }

  // Where an edge marker for something off-screen sits: the point on the
  // square or circular view edge along the centre-to-target line, `inset`
  // px inside so the marker's art isn't sliced by the mask.
  function edgeDot(vx, vy, half, inset, circular = false) {
    const m = circular ? Math.hypot(vx, vy) : Math.max(Math.abs(vx), Math.abs(vy));
    if (!(m > 0)) return null;
    const k = (half - inset) / m;
    return { x: vx * k, y: vy * k };
  }

  function annotationPoint(scene, x, y) {
    return typeof HeadingUp === 'undefined' ? { x, y } : HeadingUp.toScreenPt(scene, x, y);
  }
  function roundView(scene) {
    return typeof HeadingUp !== 'undefined' && HeadingUp.active(scene);
  }
  function annotationHalf(scene) {
    return scene.viewSize / (2 * (scene.mapZoom || 1));
  }
  function clampAnnotation(scene, x, y, width, height) {
    const half = annotationHalf(scene), tw = width / 2 + 2, th = height / 2 + 2;
    if (roundView(scene)) {
      const r = Math.max(0, half - Math.hypot(tw, th));
      const dx = x - scene.viewCenterX, dy = y - scene.viewCenterY;
      const k = Math.min(1, r / (Math.hypot(dx, dy) || 1));
      return { x: scene.viewCenterX + dx * k, y: scene.viewCenterY + dy * k };
    }
    return { x: Math.min(scene.viewCenterX + half - tw, Math.max(scene.viewCenterX - half + tw, x)),
      y: Math.min(scene.viewCenterY + half - th, Math.max(scene.viewCenterY - half + th, y)) };
  }

  // What's at a world-metre spot, in the words a player would use (default ping label).
  function describeAt(scene, wmx, wmy) {
    const same = (o) => sameAbsCell(scene, wmx, wmy, o.x, o.y);
    const obj = WorldGen.forEachItem('objects', (o) => (same(o) ? o : null));
    if (obj) {
      if (obj.kind === 'mineralrock') {
        const t = (typeof TIER_BY_NUM !== 'undefined') && TIER_BY_NUM[obj.yieldTier];
        return t ? `${t.name} rock` : 'Rock';
      }
      if (isTreeLike(obj.kind)) {
        return obj.species ? `${obj.species[0].toUpperCase()}${obj.species.slice(1)} tree` : 'Tree';
      }
      if (obj.kind === 'chest') return 'Chest';
      if (obj.name) return String(obj.name);
      return obj.kind[0].toUpperCase() + obj.kind.slice(1).replace(/_/g, ' ');
    }
    const wp = WorldGen.forEachItem('wildplants', (p) => (same(p) ? p : null));
    if (wp) {
      const it = (typeof ITEM_BY_ID !== 'undefined') && ITEM_BY_ID[wp.crop];
      return it ? it.name : String(wp.crop);
    }
    const cr = WorldGen.forEachItem('creatures', (c) => (same(c) ? c : null));
    if (cr) return cr.kind[0].toUpperCase() + cr.kind.slice(1).replace(/_/g, ' ');
    return '';
  }

  // ── state ────────────────────────────────────────────────────────────────
  const S = {
    scene: null, ws: null, id: null, status: 'off',
    peers: new Map(),     // id → { id, name, color, x, y, fx, fy, m, d, e, seenAt, dx, dy, spr, lbl, sh }
    pings: [],            // { id, name, color, x, y, label, at, gfx, txt }
    lastSend: 0, lastSent: null,
    backoff: RECONNECT_MIN_MS, retryTimer: null, stopped: false,
    container: null, pingMode: false, btn: null,
    everOnline: false,    // the HUD chip stays hidden until the relay has answered once
    hits: new Map(),      // enemy id → { c, f, d, gen, kill? }: own-side damage not yet sent
    hitFlushT: 0, hitTimes: [], enemyTimes: [],
    seenIds: new Map(),   // id → last announcement, for the active depth
    seenScanT: 0, seenDepth: null,
    received: new Map(),  // depth:id:sender:battles → deferred damage/death
    deadPending: new Map(),   // depth:id → { id, d }: our answer after jitter
    deadHeard: new Map(),     // depth:id → when a peer last said it was dead
    deadReplyAt: 0,
    battleSent: new Map(),    // castle key → { startedAt, at }: our last battle frame
    bossSentAt: 0,            // when our last boss feed went out
    battleDue: new Set(),     // castle keys to announce at the next reply slot
    peerBattles: new Map(),   // peer id → Map(castle key → startedAt) from their battle frames
  };

  function serverUrl() {
    if (typeof window !== 'undefined' && window.MP_SERVER_URL) return window.MP_SERVER_URL;
    const h = (typeof location !== 'undefined' && location.hostname) || '';
    if (h === 'localhost' || h === '127.0.0.1' || h === '') return 'ws://localhost:8787';
    return DEFAULT_URL;
  }

  function localEnergy(scene) {
    const save = scene.save || {};
    const max = typeof Energy !== 'undefined' ? Energy.maxEnergy(save) : (save.maxEnergy || 100);
    return Math.round(Math.min(1, Math.max(0, (Number(save.energy) || 0) / (max || 1))) * 100) / 100;
  }
  function posFrame(scene) {
    const p = toWorldPx(scene);
    const f = scene.facing || { x: 0, y: 1 };
    const moving = !!(scene._targetM && Math.hypot(scene._targetM.x - scene.playerM.x, scene._targetM.y - scene.playerM.y) > 0.2);
    return { x: +p.x.toFixed(2), y: +p.y.toFixed(2), fx: +f.x.toFixed(2), fy: +f.y.toFixed(2), m: moving ? 1 : 0, d: scene.depth || 0,
             e: localEnergy(scene) };
  }
  function send(msg) {
    if (!S.ws || S.ws.readyState !== 1) return;
    S.ws.send(JSON.stringify(msg));
    // The load profile's POWER section: every frame wakes the radio.
    if (typeof window !== 'undefined') window.__boot?.bump?.(msg.t === 'p' ? 'presence frames' : 'other relay frames');
  }

  // All enemy channels share the relay's cap, regardless of where their
  // individual timers fall. A full budget leaves work queued for the next tick.
  function sendEnemy(msg, now) {
    S.enemyTimes = S.enemyTimes.filter(t => now - t < 1000);
    if (S.enemyTimes.length >= ENEMY_MAX_PER_S) return false;
    send(msg);
    S.enemyTimes.push(now);
    return true;
  }

  // ── connection ───────────────────────────────────────────────────────────
  function start(scene) {
    S.scene = scene;
    if (!scene.save.multiplayer) { stop(scene); return; }
    S.stopped = false;
    if (!cleanName(scene.save.playerName)) { setStatus('noname'); return; }
    if (!scene.save.playerColor) { scene.save.playerColor = pickColor(); persistSave(scene.save); }
    ensureLayer(scene);
    ensureButton(scene);
    if (S.ws) return;
    connect();
    if (!S._lifecycle) {
      S._lifecycle = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') { S.ws?.close(); }
        else if (!S.stopped) {
          S.backoff = RECONNECT_MIN_MS;
          if (!S.ws) connect();
        }
      });
    }
  }
  function stop(scene) {
    if (scene) S.scene = scene;
    S.stopped = true;
    if (S.retryTimer) { clearTimeout(S.retryTimer); S.retryTimer = null; }
    if (S.ws) { const ws = S.ws; S.ws = null; S.id = null; ws.onclose = null; ws.close(); }
    clearPeers();
    if (S.scene) S.scene._peerUprightPieces = [];
    for (const p of S.pings) { p.gfx?.destroy(); p.txt?.destroy(); }
    S.pings = [];
    S.pingMode = false;
    setStatus('off');
  }
  function connect() {
    if (S.retryTimer) { clearTimeout(S.retryTimer); S.retryTimer = null; }
    let ws;
    try { ws = new WebSocket(serverUrl()); } catch (e) { setStatus('error'); scheduleRetry(); return; }
    S.ws = ws;
    setStatus('connecting');
    ws.onopen = () => {
      const sc = S.scene;
      send({ t: 'hello', name: cleanName(sc.save.playerName), color: sc.save.playerColor, ...posFrame(sc) });
    };
    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      handle(msg);
    };
    ws.onclose = () => {
      if (S.ws !== ws) return;
      S.ws = null; S.id = null;
      clearPeers();
      if (S.stopped) { setStatus('off'); return; }
      if (S.status !== 'error') setStatus('connecting');
      if (document.visibilityState !== 'hidden') scheduleRetry();
    };
    ws.onerror = () => { setStatus('error'); };
  }
  function scheduleRetry() {
    if (S.retryTimer || S.stopped) return;
    S.retryTimer = setTimeout(() => { S.retryTimer = null; if (!S.ws) connect(); }, S.backoff);
    S.backoff = Math.min(RECONNECT_MAX_MS, S.backoff * 2);
  }
  function setStatus(st) {
    S.status = st;
    paintButton();
  }
  function handle(msg) {
    const now = performance.now();
    switch (msg.t) {
      case 'welcome':
        S.id = msg.id; S.backoff = RECONNECT_MIN_MS; S.everOnline = true;
        S.seenIds.clear(); S.seenScanT = 0;   // announce what we see again to whoever is here now
        for (const p of msg.peers || []) upsertPeer(p, now, false);
        setStatus('online'); // one HUD count after the whole roster is ready
        break;
      case 'join':
        S.seenIds.clear();
        upsertPeer(msg, now); break;
      case 'p': {
        const p = S.peers.get(msg.id);
        if (p) { Object.assign(p, { x: msg.x, y: msg.y, fx: msg.fx, fy: msg.fy, m: msg.m, d: msg.d, e: peerEnergy(msg.e) }); p.seenAt = now; }
        break;
      }
      case 'leave': dropPeer(msg.id); S.peerBattles.delete(msg.id); break;
      case 'battle': onBattle(S.scene, msg); break;
      case 'boss': onBoss(S.scene, msg); break;
      case 'ping': addPing(msg, now); break;
      case 'hit': applyHit(S.scene, msg); break;
      case 'seen': onSeen(S.scene, msg, now); break;
      case 'dead': onDead(S.scene, msg, now); break;
      case 'error': setStatus('error'); break;
    }
  }
  function peerEnergy(raw) {
    const e = Number(raw);
    return Number.isFinite(e) ? Math.min(1, Math.max(0, e)) : 1;
  }
  function upsertPeer(p, now, repaint = true) {
    let cur = S.peers.get(p.id);
    if (!cur) { cur = { id: p.id, dx: null, dy: null }; S.peers.set(p.id, cur); }
    Object.assign(cur, { name: p.name, color: p.color, x: p.x, y: p.y, fx: p.fx, fy: p.fy, m: p.m, d: p.d, e: peerEnergy(p.e), seenAt: now });
    if (repaint) paintButton();
  }
  function dropPeer(id) {
    const p = S.peers.get(id);
    if (!p) return;
    hidePeerArt(p, true);
    S.peers.delete(id);
    paintButton();
  }
  function hidePeerArt(p, destroy) {
    if (!p.spr) return;
    if (destroy) { p.spr.destroy(); p.lbl.destroy(); p.sh.destroy(); p.spr = p.lbl = p.sh = null; }
    else { p.spr.setVisible(false); p.lbl.setVisible(false); p.sh.setVisible(false); }
  }
  function peerDistM(p) {
    const sc = S.scene;
    if (!sc) return Infinity;
    const wm = fromWorldPx(sc, p.x, p.y), me = playerWorldM(sc);
    return Math.hypot(wm.x - me.x, wm.y - me.y);
  }
  const isNear = (p, now) => now - p.seenAt < PEER_STALE_MS && peerDistM(p) <= PEER_NEAR_M;
  function nearCount(now) { let n = 0; for (const p of S.peers.values()) if (isNear(p, now)) n++; return n; }
  function clearPeers() { for (const id of [...S.peers.keys()]) dropPeer(id); clearEnemySync(); }

  // ── shared enemies: hits, kills, "seen" and "dead" ───────────────────────
  const sharedEnemy = (c, save) => EnemySpawns.isSharedId(c, save) && Combat.isEnemyKind(c.kind) && !Combat.isTame(c);
  const validId = (id) => typeof id === 'string' && EnemySpawns.SHARED_ID_RE.test(id);
  const round4 = (v) => Math.round(v * 1e4) / 1e4;
  const generation = (scene, c) => (c.castle ? scene?.save?.citadelBattles?.[c.castle]?.startedAt || 0 : 0);
  function clearEnemySync() {
    S.hits.clear(); S.hitTimes = []; S.enemyTimes = []; S.hitFlushT = 0;
    S.seenIds.clear(); S.seenScanT = 0; S.seenDepth = null;
    S.deadPending.clear(); S.deadHeard.clear(); S.deadReplyAt = 0; S.received.clear();
    S.battleSent.clear(); S.battleDue.clear(); S.peerBattles.clear();
  }
  function hitFrame(id, f, left, d, kill) {
    const frame = { t: 'hit', id, f: round4(Math.min(1, Math.max(0, f))), left: round4(Math.min(1, Math.max(0, left))), d };
    if (kill) frame.k = 1;
    return frame;
  }
  // AN ASSIST: a peer's kill of a foe this client's own side damaged within
  // ASSIST_MS pays this client the kill's loot too (resolveDefeat) — never its
  // ledger credit. Stamped on every own-side blow, online or not.
  const ASSIST_MS = 60000;
  function assisted(c, now = Date.now()) {
    return Number.isFinite(c?._ownHitAt) && now - c._ownHitAt <= ASSIST_MS;
  }
  function reportHit(scene, c, dealt, source) {
    if (dealt > 0 && c && Combat.isSharedHit(source)) c._ownHitAt = Date.now();
    if (S.status !== 'online' || !(dealt > 0) || !Combat.isSharedHit(source) || !sharedEnemy(c, scene.save)) return false;
    let h = S.hits.get(c.id);
    if (!h) S.hits.set(c.id, h = { c, f: 0, d: scene.depth || 0, gen: generation(scene, c) });
    h.f += dealt / (Combat.maxHp(c) || 1);
    return true;
  }
  function reportKill(scene, c, source) {
    if (S.status !== 'online' || !Combat.isSharedHit(source) || !sharedEnemy(c, scene.save)) return false;
    const h = S.hits.get(c.id);
    S.hits.set(c.id, { c, f: h ? h.f : 0, d: scene.depth || 0, gen: generation(scene, c), kill: true });
    flushHits(performance.now(), true);
    return true;
  }
  function flushHits(now, urgent = false) {
    if (!S.hits.size || (!urgent && now - S.hitFlushT < HIT_FLUSH_MS)) return;
    S.hitFlushT = now;
    S.hitTimes = S.hitTimes.filter(t => now - t < 1000);
    const pending = [...S.hits].sort((a, b) => Number(!!b[1].kill) - Number(!!a[1].kill));
    for (const [id, h] of pending) {
      if (S.hitTimes.length >= HIT_MAX_PER_S) break;
      if (h.d !== (S.scene?.depth || 0) || h.gen !== generation(S.scene, h.c) || !sharedEnemy(h.c, S.scene?.save)) { S.hits.delete(id); continue; }
      if (!h.kill && h.f < HIT_F_MIN) continue;
      const frame = hitFrame(id, h.f, h.kill ? 0 : Combat.hpFraction(h.c), h.d, h.kill);
      if (!sendEnemy(frame, now)) break;
      S.hits.delete(id);
      S.hitTimes.push(now);
    }
  }

  // Temporary no-op stubs for callers in app.js / scene_creatures.js (Batch 3 cleanup).
  function shouldApplyDamage() { return true; }
  function enemyTarget() { return null; }

  // The loaded creatures (this level's tile cache) with any of `ids`.
  function findCreatures(ids) {
    const out = new Map();
    WorldGen.forEachItem('creatures', (o) => {
      if (ids.has(o.id) && !out.has(o.id)) out.set(o.id, o);
      return out.size === ids.size;
    });
    return out;
  }
  function applyHit(scene, msg, c = null, defer = true) {
    if (!scene || !scene.save || !msg || !validId(msg.eid)) return false;
    if (!Number.isInteger(msg.d) || msg.d < 0) return false;
    const f = Number(msg.f);
    if (!(f >= 0 && f <= 1)) return false;
    if ((scene.save.caught || []).includes(msg.eid)) return false;
    if (msg.d === (scene.depth || 0)) c = c || findCreatures(new Set([msg.eid])).get(msg.eid);
    if (msg.d !== (scene.depth || 0) || !c) {
      if (defer) rememberHit(msg, performance.now());
      return false;
    }
    if (!sharedEnemy(c, scene.save)) return false;
    if (c.castle && !battleShared(scene.save, msg.id, c.castle)) return false;
    const peer = Combat.PEER_SOURCE;
    const amount = f * Combat.maxHp(c);
    let dead = false;
    if (amount > 0) {
      if (c._surfaceInactive) {
        Combat.damageDealt(c, amount, { exact: true });
        c._lastDamagedT = Date.now();
        if (Combat.hp(c) <= 0) { scene.resolveDefeat(c, peer); dead = true; }
      } else {
        dead = !!scene._damageEnemy(c, amount, peer, { exact: true });
      }
    }
    if (msg.k === 1 && !dead) { c._hp = 0; scene.resolveDefeat(c, peer); }
    return true;
  }

  function rememberHit(msg, now) {
    const battles = new Map(S.peerBattles.get(msg.id) || []);
    const key = `${msg.d}:${msg.eid}:${msg.id}:${JSON.stringify([...battles])}`, old = S.received.get(key);
    const kill = msg.k === 1 || old?.k === 1;
    S.received.delete(key);
    S.received.set(key, { id: msg.id, eid: msg.eid, d: msg.d, battles,
      f: Math.min(1, (old?.f || 0) + Number(msg.f)),
      k: kill ? 1 : 0, until: now + (kill ? RECEIVED_DEAD_TTL_MS : RECEIVED_HIT_TTL_MS) });
    while (S.received.size > RECEIVED_MAX) S.received.delete(S.received.keys().next().value);
  }
  function applyReceived(scene, now) {
    const ids = new Set();
    for (const [key, h] of S.received) {
      if (now >= h.until || scene.save.caught?.includes(h.eid)) S.received.delete(key);
      else if (h.d === (scene.depth || 0)) ids.add(h.eid);
    }
    if (!ids.size) return;
    const found = findCreatures(ids);
    for (const [key, h] of S.received) {
      if (h.d !== (scene.depth || 0)) continue;
      const c = found.get(h.eid);
      if (!c) continue;
      S.received.delete(key);
      // A cached kill from an expired battle must not kill its next garrison.
      if (c.castle && h.battles.get(c.castle) !== scene.save.citadelBattles?.[c.castle]?.startedAt) continue;
      applyHit(scene, h, c, false);
    }
  }

  function scanSeen(scene, now) {
    if (now - S.seenScanT < SEEN_MS) return;
    S.seenScanT = now;
    applyReceived(scene, now);
    const d = scene.depth || 0;
    if (S.seenDepth !== d) { S.seenDepth = d; S.seenIds.clear(); }
    const pc = scene.playerToWorldCell?.();
    if (!pc) return;
    const caught = setOf(scene.save.caught), live = new Set(), candidates = [];
    WorldGen.forEachItemNear('creatures', pc.tx, pc.ty, (c) => {
      if (live.has(c.id) || caught.has(c.id) || !sharedEnemy(c, scene.save) || !(Combat.hp(c) > 0)) return;
      live.add(c.id);
      const last = S.seenIds.get(c.id) ?? -Infinity;
      if (now - last >= SEEN_RETRY_MS) candidates.push({ id: c.id, last });
    });
    for (const id of S.seenIds.keys()) if (!live.has(id)) S.seenIds.delete(id);
    const ids = candidates.sort((a, b) => a.last - b.last).slice(0, SEEN_MAX_IDS).map(c => c.id);
    if (!ids.length) return;
    if (sendEnemy({ t: 'seen', ids, d }, now)) for (const id of ids) S.seenIds.set(id, now);
  }
  function onSeen(scene, msg, now) {
    if (!scene || !scene.save || !Array.isArray(msg.ids) || !Number.isInteger(msg.d)) return;
    const caught = setOf(scene.save.caught);
    let any = false;
    for (const id of msg.ids) {
      const key = `${msg.d}:${id}`;
      if (!validId(id) || !caught.has(id) || S.deadPending.has(key)) continue;
      const castle = guardBattleKey(scene.save, id);
      if (castle && !battleShared(scene.save, msg.id, castle)) continue;
      if (now - (S.deadHeard.get(key) ?? -Infinity) < DEAD_HEARD_MS) continue;
      S.deadPending.set(key, { id, d: msg.d });
      any = true;
    }
    if (any && !(S.deadReplyAt > now)) {
      S.deadReplyAt = now + DEAD_JITTER_MIN_MS + Math.random() * (DEAD_JITTER_MAX_MS - DEAD_JITTER_MIN_MS);
    }
  }
  function flushDead(now) {
    if (!S.deadPending.size || now < S.deadReplyAt) return;
    for (const [id] of S.deadPending) {
      if (now - (S.deadHeard.get(id) ?? -Infinity) < DEAD_HEARD_MS) S.deadPending.delete(id);
    }
    if (!S.deadPending.size) return;
    const d = S.deadPending.values().next().value.d;
    const ids = [];
    for (const { id, d: dd } of S.deadPending.values()) {
      if (dd !== d) continue;
      ids.push(id);
      if (ids.length >= SEEN_MAX_IDS) break;
    }
    if (!sendEnemy({ t: 'dead', ids, d }, now)) return;
    for (const id of ids) { const key = `${d}:${id}`; S.deadPending.delete(key); S.deadHeard.set(key, now); }
    S.deadReplyAt = now + DEAD_JITTER_MAX_MS;
  }
  function onDead(scene, msg, now) {
    if (!scene || !scene.save || !Array.isArray(msg.ids) || !Number.isInteger(msg.d) || msg.d < 0) return;
    const ids = new Set(msg.ids.filter(validId));
    const found = msg.d === (scene.depth || 0) ? findCreatures(ids) : new Map();
    for (const id of ids) {
      const key = `${msg.d}:${id}`;
      S.deadHeard.set(key, now); S.deadPending.delete(key);
      const hit = { id: msg.id, eid: id, f: 0, d: msg.d, k: 1 };
      if (found.has(id)) applyHit(scene, hit, found.get(id));
      else if (!scene.save.caught?.includes(id)) rememberHit(hit, now);
    }
    if (S.deadHeard.size > 512) {
      for (const [id, t] of S.deadHeard) if (now - t >= DEAD_HEARD_MS) S.deadHeard.delete(id);
    }
  }

  // ── shared castle battles ────────────────────────────────────────────────
  function battleShared(save, pid, key) {
    const b = save?.citadelBattles?.[key];
    if (!b || !Houses.citadelBattleActive(save, key)) return false;
    return S.peerBattles.get(pid)?.get(key) === b.startedAt;
  }
  function guardBattleKey(save, id) {
    for (const [key, b] of Object.entries(save?.citadelBattles || {})) {
      if ((b.guardIds || []).some(g => id === g || id.startsWith(g + '_'))) return key;
    }
    return null;
  }
  function onBattle(scene, msg) {
    if (!scene || !scene.save || msg.d !== 0 || !Houses.isCitadelKey(msg.key)) return false;
    if (!Number.isSafeInteger(msg.startedAt) || !Number.isInteger(msg.id)) return false;
    let theirs = S.peerBattles.get(msg.id);
    if (!theirs) S.peerBattles.set(msg.id, theirs = new Map());
    theirs.set(msg.key, msg.startedAt);
    scene._expireCitadelBattles?.();
    const result = Houses.adoptCitadelBattle(scene.save, msg.key, msg.startedAt);
    if (result) {
      persistSave(scene.save);
      scene._lastLairT = -Infinity;
      S.battleDue.add(msg.key);
      if (result === 'adopted') {
        const who = S.peers.get(msg.id)?.name || 'Another player';
        scene._toast?.(`⚔️ ${who} is storming the ${CastleStyles.get(msg.key).name} — join the fight`, { tier: 'sub' });
      }
    } else {
      const ours = scene.save.citadelBattles?.[msg.key];
      if (ours && ours.startedAt < msg.startedAt && Houses.citadelBattleActive(scene.save, msg.key)) S.battleDue.add(msg.key);
    }
    return result;
  }
  function flushBattles(scene, now) {
    if ((scene.depth || 0) !== 0) return;
    for (const [key, b] of Object.entries(scene.save.citadelBattles || {})) {
      if (!Houses.isCitadelKey(key) || !Houses.citadelBattleActive(scene.save, key)
          || Houses.isCastleClaimed(scene.save, { castle: key })) continue;
      const last = S.battleSent.get(key);
      const fresh = !last || last.startedAt !== b.startedAt;
      const due = !fresh && S.battleDue.has(key) && now - last.at >= BATTLE_REPLY_MS;
      if (!fresh && !due && now - last.at < BATTLE_MS) continue;
      if (!sendEnemy({ t: 'battle', key, startedAt: b.startedAt, d: 0 }, now)) break;
      S.battleSent.set(key, { startedAt: b.startedAt, at: now });
      S.battleDue.delete(key);
    }
  }

  // ── shared boss fights ───────────────────────────────────────────────────
  function flushBosses(scene, now) {
    if (!(scene.mPerPx > 0) || !scene._serpentPieces) return;
    const kind = BossEncounters.KINDS.serpent;
    if (now - S.bossSentAt < kind.feedMs) return;
    for (const e of BossEncounters.list(scene.save)) {
      if (e.kind !== 'serpent' || e.record.own !== true || (e.record.depth || 0) !== (scene.depth || 0)) continue;
      const head = scene._serpentPieces(e.key).head;
      if (!head || !BOSS_KEY_RE.test(e.key)) continue;
      if (!sendEnemy({ t: 'boss', key: e.key, startedAt: e.record.startedAt, d: scene.depth || 0, tier: e.record.tier || 1,
        x: round4(head.x / scene.mPerPx), y: round4(head.y / scene.mPerPx), h: round4(head._heading || 0) }, now)) return;
      S.bossSentAt = now;
    }
  }
  function onBoss(scene, msg) {
    if (!scene?.save || typeof msg.key !== 'string' || !BOSS_KEY_RE.test(msg.key)
        || !Number.isSafeInteger(msg.startedAt) || !Number.isInteger(msg.d)
        || ![msg.x, msg.y, msg.h].every(Number.isFinite) || !(scene.mPerPx > 0)) return false;
    const fresh = !BossEncounters.get(scene.save, 'serpent', msg.key);
    const at = fromWorldPx(scene, msg.x, msg.y);
    const tier = Number.isInteger(msg.tier) && msg.tier >= 1 ? msg.tier : 1;
    const ok = !!scene._adoptSerpent?.(msg.key, msg.startedAt, msg.d, { x: at.x, y: at.y, h: msg.h }, Date.now(), tier);
    if (ok && fresh) {
      const who = S.peers.get(msg.id)?.name || 'Another player';
      scene._toast?.(`⚔️ ${who} raised a serpent — join the fight`, { tier: 'sub' });
    }
    return ok;
  }

  // ── drawing ──────────────────────────────────────────────────────────────
  function ensureLayer(scene) {
    if (S.container) return;
    S.container = scene.add.container(0, 0).setDepth(9.8);
    const mask = scene.worldContainer?.mask || scene.player?.mask;
    if (mask) S.container.setMask(mask);
    S.dotGfx = scene.add.graphics();
    S.barGfx = scene.add.graphics();
    S.container.add(S.dotGfx);
    S.container.add(S.barGfx);
  }
  function makePeerArt(scene, p) {
    p.sh = scene.add.image(0, 0, 'bldg_shadow').setOrigin(0.5, 0.5).setDisplaySize(17, 6).setAlpha(0.34);
    const baseArt = SpriteLayout.PLAYER_ART.farmer;
    const art = typeof PlayerRobeArt !== 'undefined' ? PlayerRobeArt.resolve(scene, baseArt, p.color) : baseArt;
    p.spr = scene.add.sprite(0, 0, art.sheet, 0).setScale(art.scale).setTint(art.robeColor != null ? 0xffffff : p.color);
    p.spr._mpArt = art;
    p.spr._mpPeer = true;
    playDirected(p.spr, 'idle', 0, 1);
    p.lbl = scene.add.text(0, 0, p.name, {
      ...phaserFontUI('bold 10px'), color: cssOf(p.color),
      stroke: '#000', strokeThickness: 3, padding: { x: 2, y: 1 },
    }).setOrigin(0.5, 1);
    scene.shadowContainer.add(p.sh);
    scene.worldContainer.add(p.spr);
    S.container.add(p.lbl);
  }
  function playDirected(spr, base, fx, fy) {
    let dir = 'down';
    if (Math.abs(fx) > Math.abs(fy)) dir = fx < 0 ? 'left' : 'right';
    else if (fy < 0) dir = 'up';
    const key = `${(spr._mpArt || SpriteLayout.PLAYER_ART.farmer).sheet}-${base}-${dir}`;
    if (spr.anims.currentAnim?.key !== key) spr.play(key);
  }
  function drawPeers(scene, now, dt) {
    const half = annotationHalf(scene);
    S.dotGfx?.clear();
    S.barGfx?.clear();
    const k = 1 - Math.exp(-dt / 0.065);
    for (const p of S.peers.values()) {
      if (!isNear(p, now)) { if (p.spr) { hidePeerArt(p, true); paintButton(); } continue; }
      const wm = fromWorldPx(scene, p.x, p.y);
      const s = worldMetersToScreen(scene, wm.x, wm.y);
      if (p.dx == null || Math.hypot(s.x - p.dx, s.y - p.dy) > 96) { p.dx = s.x; p.dy = s.y; }
      else { p.dx += (s.x - p.dx) * k; p.dy += (s.y - p.dy) * k; }
      const vx = p.dx - scene.viewCenterX, vy = p.dy - scene.viewCenterY;
      const onScreen = (p.d || 0) === (scene.depth || 0)
        && (roundView(scene) ? Math.hypot(vx, vy) < half
          : Math.abs(vx) < half + 24 && Math.abs(vy) < half + 24);
      if (typeof Visibility !== 'undefined' && Visibility.hidden(scene, wm.x, wm.y)) {
        hidePeerArt(p, false); continue;
      }
      if (!onScreen) { hidePeerArt(p, false); drawPeerDot(scene, p); continue; }
      if (!p.spr) makePeerArt(scene, p);
      const walking = p.m && (now - p.seenAt) < 1500;
      const facing = typeof HeadingUp === 'undefined' ? { x: p.fx, y: p.fy }
        : HeadingUp.toScreenVec(scene, p.fx, p.fy);
      playDirected(p.spr, walking ? 'walk' : 'idle', facing.x, facing.y);
      p.spr.setPosition(p.dx, p.dy + scene.playerFeetNudgeY).setVisible(true);
      p.spr._huAnchor = { x: p.dx, y: p.dy };
      const feet = screenToWorldMeters(scene, p.dx, p.dy);
      scene._peerUprightPieces.push({
        sprite: p.spr, groundY: feet.y, rank: 3,
        wallSeat: { x: feet.x, halfW: scene.cellM / 2 },
      });
      p.sh.setPosition(p.dx, p.dy - 1).setVisible(true);
      const label = annotationPoint(scene, p.dx, p.dy);
      p.lbl.setPosition(label.x, label.y + scene.playerFeetNudgeY - 23).setVisible(true);
      drawPeerHealth(scene, p);
    }
  }
  function drawPeerHealth(scene, p) {
    if (!S.barGfx || !scene._drawEnemyHealthBar || !(p.e < 1)) return;
    const anchor = annotationPoint(scene, p.dx, p.dy);
    const top = Math.round(anchor.y + scene.playerFeetNudgeY - 23) + 1;
    scene._drawEnemyHealthBar(S.barGfx, Math.round(anchor.x), top, p.e, 1);
  }
  function drawPeerDot(scene, p) {
    if (!S.dotGfx) return;
    if ((p.d || 0) !== (scene.depth || 0)) return;
    const anchor = annotationPoint(scene, p.dx, p.dy);
    const e = edgeDot(anchor.x - scene.viewCenterX, anchor.y - scene.viewCenterY,
      annotationHalf(scene), PEER_DOT_INSET, roundView(scene));
    if (!e) return;
    const x = scene.viewCenterX + e.x, y = scene.viewCenterY + e.y;
    S.dotGfx.fillStyle(0x000000, 0.55).fillCircle(x, y, PEER_DOT_R + 1.5);
    S.dotGfx.fillStyle(p.color, 0.95).fillCircle(x, y, PEER_DOT_R);
  }

  // ── pings ────────────────────────────────────────────────────────────────
  function addPing(msg, now) {
    const scene = S.scene;
    const mine = msg.id === S.id;
    const ping = { id: msg.id, name: msg.name, color: msg.color, x: msg.x, y: msg.y, label: msg.label || '', at: now };
    S.pings = S.pings.filter(q => { if (q.id === ping.id) { q.gfx?.destroy(); q.txt?.destroy(); return false; } return true; });
    S.pings.push(ping);
    if (!mine) {
      const wm = fromWorldPx(scene, ping.x, ping.y), me = playerWorldM(scene);
      const dx = wm.x - me.x, dy = wm.y - me.y;
      const dist = Math.round(Math.hypot(dx, dy));
      const direction = typeof HeadingUp === 'undefined' ? { x: dx, y: dy } : HeadingUp.toScreenVec(scene, dx, dy);
      const arrow = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'][((Math.round(Math.atan2(direction.y, direction.x) / (Math.PI / 4)) % 8) + 8) % 8];
      scene._toast?.(`📍 ${ping.name}: ${ping.label || 'here'} · ${dist} m ${arrow}`, { tier: 'sub', color: cssOf(ping.color) });
    }
  }
  function drawPings(scene, now) {
    if (!S.pings.length) return;
    for (let i = S.pings.length - 1; i >= 0; i--) {
      const q = S.pings[i];
      if (now - q.at > PING_TTL_MS) { q.gfx?.destroy(); q.txt?.destroy(); S.pings.splice(i, 1); }
    }
    const half = annotationHalf(scene);
    for (const q of S.pings) {
      const wm = fromWorldPx(scene, q.x, q.y);
      const world = worldMetersToScreen(scene, wm.x, wm.y);
      const s = annotationPoint(scene, world.x, world.y);
      if (!q.gfx) {
        q.gfx = scene.add.graphics();
        q.txt = scene.add.text(0, 0, '', {
          ...phaserFontUI('bold 10px'), color: cssOf(q.color),
          stroke: '#000', strokeThickness: 3, padding: { x: 2, y: 1 },
        }).setOrigin(0.5, 1);
        S.container.add([q.gfx, q.txt]);
      }
      const t = (now - q.at) / 1000;
      const vx = s.x - scene.viewCenterX, vy = s.y - scene.viewCenterY;
      q.gfx.clear();
      if (roundView(scene) ? Math.hypot(vx, vy) <= half : Math.abs(vx) <= half && Math.abs(vy) <= half) {
        const bob = Math.sin(t * 4) * 3;
        const r = 12 + 4 * (0.5 + 0.5 * Math.sin(t * 3));
        q.gfx.lineStyle(2, q.color, 0.9).strokeCircle(s.x, s.y, r);
        q.gfx.lineStyle(1, 0x000000, 0.5).strokeCircle(s.x, s.y, r + 1.5);
        setPingText(q, `📍 ${q.name}${q.label ? ': ' + q.label : ''}`);
        const label = clampAnnotation(scene, s.x, s.y - 18 + bob - q.txt.height / 2, q.txt.width, q.txt.height);
        q.txt.setOrigin(0.5, 0.5).setPosition(label.x, label.y).setVisible(true);
        continue;
      }
      const me = playerWorldM(scene);
      const dxm = wm.x - me.x, dym = wm.y - me.y;
      const dist = Math.hypot(dxm, dym);
      if (dist > PING_ARROW_MAX_M) { q.txt.setVisible(false); continue; }
      const edge = edgeDot(vx, vy, half, PING_ARROW_INSET, roundView(scene));
      if (!edge) { q.txt.setVisible(false); continue; }
      const ex = scene.viewCenterX + edge.x, ey = scene.viewCenterY + edge.y;
      const cos = Math.cos(Math.atan2(vy, vx)), sin = Math.sin(Math.atan2(vy, vx));
      const len = 9 + 2 * (0.5 + 0.5 * Math.sin(t * 3));
      const tipX = ex + cos * len, tipY = ey + sin * len;
      const ax = ex - cos * len - sin * 6, ay = ey - sin * len + cos * 6;
      const bx = ex - cos * len + sin * 6, by = ey - sin * len - cos * 6;
      q.gfx.fillStyle(q.color, 0.95).fillTriangle(tipX, tipY, ax, ay, bx, by);
      q.gfx.lineStyle(1, 0x000000, 0.6).strokeTriangle(tipX, tipY, ax, ay, bx, by);
      setPingText(q, `📍 ${q.name} · ${Math.round(dist)} m`);
      const label = clampAnnotation(scene, ex - cos * 24, ey - sin * 24, q.txt.width, q.txt.height);
      q.txt.setOrigin(0.5, 0.5).setPosition(label.x, label.y).setVisible(true);
    }
  }
  function setPingText(q, s) {
    if (q._txtStr === s) return;
    q._txtStr = s;
    q.txt.setText(s);
  }
  function ping(scene, wmx, wmy) {
    if (S.status !== 'online') { scene._toast?.('Not connected', { tier: 'note' }); return false; }
    const label = describeAt(scene, wmx, wmy);
    send({ t: 'ping', x: +(wmx / scene.mPerPx).toFixed(2), y: +(wmy / scene.mPerPx).toFixed(2), label });
    addPing({ id: S.id, name: scene.save.playerName, color: scene.save.playerColor,
              x: wmx / scene.mPerPx, y: wmy / scene.mPerPx, label }, performance.now());
    scene._toast?.(`📍 Pinged ${label || 'this spot'}`, { tier: 'note' });
    return true;
  }
  function consumeTap(scene, sx, sy) {
    if (!S.pingMode) return false;
    S.pingMode = false;
    paintButton();
    const half = scene.viewSize / 2;
    if (Math.abs(sx - scene.viewCenterX) > half || Math.abs(sy - scene.viewCenterY) > half) return false;
    const wm = screenToWorldMeters(scene, sx, sy);
    ping(scene, wm.x, wm.y);
    return true;
  }

  // ── HUD button ───────────────────────────────────────────────────────────
  function ensureButton(scene) {
    if (S.btn || typeof document === 'undefined') return;
    const btn = document.createElement('button');
    btn.id = 'mp-btn';
    btn.className = 'hud-action';
    btn.style.cssText =
      'position:fixed;' +
      'bottom:calc(4px + env(safe-area-inset-bottom, 0px));' +
      'left:calc(var(--phone-left, 0px) + 8px);z-index:7;' +
      'display:none;align-items:center;gap:6px;' +
      'padding:6px 10px;border-radius:8px;cursor:pointer;' +
      'color:#9fd8ff;border:2px solid #3a6c8c;background:rgba(10,20,30,.85);' +
      'font:700 12px var(--font-ui);';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (S.status !== 'online') return;
      S.pingMode = !S.pingMode;
      paintButton();
      if (S.pingMode) scene._toast?.('Tap the map to ping a spot for other players', { tier: 'note' });
    });
    document.body.appendChild(btn);
    S.btn = btn;
  }
  function paintButton() {
    const btn = S.btn;
    if (!btn) return;
    if (S.status === 'noname' || S.status === 'off' || !S.everOnline) { btn.style.display = 'none'; return; }
    btn.style.display = 'flex';
    const n = nearCount(performance.now());
    if (S.status !== 'online') { btn.textContent = '👥 …'; btn.style.opacity = '.6'; return; }
    btn.style.opacity = '1';
    btn.textContent = S.pingMode ? '📍…' : `📍 · 👥 ${n}`;
    btn.style.borderColor = S.pingMode ? '#ffd24a' : '#3a6c8c';
  }

  // ── per-frame ────────────────────────────────────────────────────────────
  function tick(scene) {
    scene._peerUprightPieces = [];
    if (S.status === 'noname' && cleanName(scene.save.playerName)) start(scene);
    if (!S.container) return;
    const now = performance.now();
    const dt = Math.min(0.25, (now - (S.lastTick || now)) / 1000);
    S.lastTick = now;
    if (S.status === 'online') {
      const f = posFrame(scene);
      const prev = S.lastSent;
      const changed = !prev || f.x !== prev.x || f.y !== prev.y || f.m !== prev.m || f.d !== prev.d || f.e !== prev.e
        || f.fx * prev.fx + f.fy * prev.fy < FACING_SEND_DOT * Math.hypot(f.fx, f.fy) * Math.hypot(prev.fx, prev.fy);
      if ((changed && now - S.lastSend >= 1000 / SEND_HZ) || now - S.lastSend >= HEARTBEAT_MS) {
        send({ t: 'p', ...f }); S.lastSend = now; S.lastSent = f;
      }
      flushHits(now);
      scanSeen(scene, now);
      flushDead(now);
      flushBattles(scene, now);
      flushBosses(scene, now);
    }
    if (roundView(scene)) {
      const a = HeadingUp.angle(scene), c = Math.cos(a), s = Math.sin(a);
      const cx = scene.viewCenterX, cy = scene.viewCenterY;
      S.container.setPosition(cx - c * cx - s * cy, cy + s * cx - c * cy).setRotation(-a);
    }
    drawPeers(scene, now, dt);
    drawPings(scene, now);
    const n = nearCount(now);
    if (n !== S._nearN) { S._nearN = n; paintButton(); }
  }

  function persistIdentity(scene, startIfOffline = false) {
    persistSave(scene.save);
    if (!S.ws || S.scene !== scene) {
      if (startIfOffline) start(scene);
      return;
    }
    const ws = S.ws; S.ws = null; S.id = null; ws.onclose = null; ws.close();
    clearPeers();
    S.status = 'off';
    start(scene);
  }

  function setColor(scene, color) {
    if (!COLORS.includes(color)) return false;
    scene.save.playerColor = color;
    persistIdentity(scene);
    scene._playDirected?.(scene.player, 'idle');
    return true;
  }

  function setName(scene, name) {
    const n = cleanName(name);
    if (!n) return false;
    scene.save.playerName = n;
    if (!scene.save.playerColor) scene.save.playerColor = pickColor();
    persistIdentity(scene, true);
    return true;
  }

  return { start, stop, tick, httpUrl: () => serverUrl().replace(/^ws:/, 'http:').replace(/^wss:/, 'https:').replace(/\/$/, ''), shouldApplyDamage, enemyTarget, assisted, ASSIST_MS, consumeTap, setName, setColor, reportHit, reportKill, applyHit,
           onBattle, onBoss, flushBosses, BOSS_KEY_RE, battleShared,
           BATTLE_MS, BATTLE_REPLY_MS,
           HIT_FLUSH_MS, HIT_MAX_PER_S, SEEN_MS, SEEN_RETRY_MS, SEEN_MAX_IDS, DEAD_JITTER_MAX_MS, DEAD_HEARD_MS,
           cleanName, pickColor, toWorldPx, fromWorldPx, describeAt, edgeDot,
           COLORS, NAME_MAX, PEER_NEAR_M, PEER_DOT_INSET };
})();
if (typeof window !== 'undefined') window.Multiplayer = Multiplayer;
