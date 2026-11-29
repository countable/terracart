// Maud, the survivor (NPC.STORY_ROLES.witness), arrives hunted by a goblin
// archer. Records are per-save overlays; combat, death and NPC rest remain
// shared rules.
const StoryEncounters = (() => {
  // WHEN it arms: her row's minMemories (Oct 2026, owner's call; it was the
  // sixth rebuilt home). She stays where she was saved; the trailer never
  // seats her (STORY_ROLES `arrives`). The save key keeps its old name: it
  // is a stored id.
  const armAtMemories = () => NPC.STORY_ROLES.witness.minMemories;
  const KEY = 'fourth_home';
  const WORRIED = 'A goblin archer has been hunting me. Please help me!';
  const THANKS = 'You stopped the archer. Thank you! Take this starfruit seed.';
  const persist = scene => Save.persist(scene.save);
  function arm(scene) {
    if (scene.save.storyEncounter || typeof MemoryStory === 'undefined'
        || MemoryStory.total(scene.save) < armAtMemories()) return false;
    scene.save.storyEncounter = {
      key: KEY, npcId: `story_${KEY}_survivor`,
      enemyId: `story_${KEY}_survivor_archer`, status: 'hunted', greeted: false,
    };
    persist(scene);
    return true;
  }
  const canRun = (scene, held = true) => MemoryStory.canRunBeat(scene, { held });
  function surfaceEntries() { return WorldGen.tileCacheFor(0); }
  function find(id) {
    for (const entry of surfaceEntries().values()) {
      const c = (entry.creatures || []).find(c => c.id === id);
      if (c) return c;
    }
    return null;
  }
  function seat(scene, x, y, kind, other) {
    const cell = scene.cellAt(x, y);
    if (!cell?.loaded) return null;
    const entry = surfaceEntries().get(WorldGen.tileKey(cell.tx, cell.ty));
    if (!entry?._spawned || !entry._spawnOpts) return null;
    const n = entry.cellsPerEdge, cm = scene.tileEdgeM / n;
    const px = (cell.tx + (cell.ix + 0.5) / n) * scene.tileEdgeM;
    const py = (cell.ty + (cell.iy + 0.5) / n) * scene.tileEdgeM;
    if (other && Math.hypot(px - other.x, py - other.y) < cm * 0.8) return null;
    if (kind !== 'npc' && scene.inHomeRing?.(px, py)) return null;
    if (WorldGen.privateVetoAt?.(cell.tx, cell.ty, cell.ix, cell.iy)) return null;
    if (kind === 'npc') {
      if ((entry.creatures || []).some(c => !(scene.save.caught || []).includes(c.id) && Math.hypot(c.x - px, c.y - py) < cm * .8)) return null;
      if (!NPC.canStandAt(scene, null, px, py, { requireEntry: true, depth: 0, spawnOpts: entry._spawnOpts })) return null;
    } else if (!CreatureSpawns.canPlaceAt(scene, entry, px, py, kind, { clearance: cm * .8 })) return null;
    return { x: px, y: py, tx: cell.tx, ty: cell.ty };
  }
  function choose(scene, kind, other, anchor) {
    const { x, y } = anchor;
    // Beside Home for the neighbour, just outside its ward for the foe.
    // Never defeat the Home ward to force a scene.
    const first = kind === 'npc' ? 1 : 3, last = kind === 'npc' ? 2 : 4;
    return WorldGen.ringCells(0, 0, first, last,
      (dx, dy) => seat(scene, x + dx * scene.cellM, y + dy * scene.cellM, kind, other));
  }
  function materialize(scene, q, prop, kind, id) {
    if (kind === 'npc' && scene.save.npcHomes?.[id]?.houseId) return find(id) || null;
    if ((scene.save.caught || []).includes(id)) return null;
    const existing = find(id);
    if (existing) return existing;
    let p = q[prop];
    if (!p) return null;
    let entry = surfaceEntries().get(WorldGen.tileKey(p.tx, p.ty));
    if (!entry?._spawned) return null;
    // Rebuilt tiles can have new roads or player structures. Keep the quest
    // pending instead of putting a person or foe on newly occupied ground.
    const legal = seat(scene, p.x, p.y, kind);
    if (!legal) {
      const replacement = choose(scene, kind, q[prop === 'npc' ? 'enemy' : 'npc'], p);
      if (!replacement) return null;
      q[prop] = p = replacement;
      entry = surfaceEntries().get(WorldGen.tileKey(p.tx, p.ty));
      persist(scene);
    }
    const fields = kind === 'npc'
      ? { ...NPC.storyNeighbour(id, 'witness'), storyEncounter: KEY, homeX: p.x, homeY: p.y }
      : { shiny: false, storyEncounter: KEY };
    const c = CreatureSpawns.createOwned('story-witness', q.key || KEY, kind, p.x, p.y, id, fields);
    if (kind === 'npc') NPC.restore?.(scene, c);
    CreatureSpawns.register(entry, c);
    return c;
  }
  // Credit is the one kill predicate (Macros.slainByPlayer): her archer in
  // save.caught, felled by the player's side.
  function defeated(scene, victim, source = 'player') {
    const q = scene.save.storyEncounter;
    if (!q || victim?.id !== q.enemyId || q.status !== 'hunted'
        || !Macros.slainByPlayer(scene.save, q.enemyId, source)) return false;
    q.status = 'grateful';
    persist(scene);
    return true;
  }
  function tick(scene, now = Date.now()) {
    if (scene.depth > 0) return;
    arm(scene);
    const q = scene.save.storyEncounter;
    if (!q) return;
    defeated(scene, { id: q.enemyId });
    if (now < (scene._storyEncounterNext || 0)) return;
    scene._storyEncounterNext = now + 1000;
    if (!q.homeAnchor) {
      // Old saves may have seated the pair wherever the sixth memory landed.
      // Move that pair once, on returning home, without replaying its reward.
      if (!MemoryStory.atHome(scene)) return;
      const home = scene.homeWorldPos();
      if (q.npc && !scene.inHomeRing(q.npc.x, q.npc.y)) {
        for (const entry of surfaceEntries().values()) {
          if (entry.creatures) entry.creatures = entry.creatures.filter(c => c.id !== q.npcId && c.id !== q.enemyId);
        }
        delete q.npc;
        delete q.enemy;
      }
      q.homeAnchor = { x: home.x, y: home.y };
      persist(scene);
    }
    const needsEnemy = q.status === 'hunted' && !(scene.save.caught || []).includes(q.enemyId);
    if (!q.npc || (needsEnemy && !q.enemy)) {
      if (!MemoryStory.atHome(scene) || !canRun(scene, false)) return;
      const npc = q.npc || choose(scene, 'npc', null, q.homeAnchor);
      const enemy = q.enemy || (needsEnemy && npc && choose(scene, 'goblin_archer', npc, q.homeAnchor));
      if (!npc || (needsEnemy && !enemy)) return;
      q.npc = npc;
      if (enemy) q.enemy = enemy;
      persist(scene);
    }
    const c = materialize(scene, q, 'npc', 'npc', q.npcId);
    if (q.status === 'hunted') materialize(scene, q, 'enemy', 'goblin_archer', q.enemyId);
    const near = c && Math.hypot(c.x - scene.startWorldM.x - scene.playerM.x, c.y - scene.startWorldM.y - scene.playerM.y) <= scene.cellM * 5;
    if (!q.greeted && near && find(q.enemyId) && canRun(scene) && !NPC.isDormant?.(c)) {
      MemoryStory.grantGiftDialog(scene, { speaker: c, body: WORRIED, onCommit: () => { q.greeted = true; } });
    }
  }
  function interact(scene, c) {
    const q = scene.save.storyEncounter;
    // Once the seed is given she speaks as the survivor (MemoryStory).
    if (!q || c.id !== q.npcId || q.status === 'rewarded') return false;
    if (!canRun(scene, false) || NPC.isDormant?.(c)) return true;
    defeated(scene, { id: q.enemyId });
    if (q.status === 'grateful') {
      // Defer refresh so the gift and its spent flag persist together. A full
      // bag leaves the reward claimable on the player's next visit.
      MemoryStory.grantGiftDialog(scene, {
        speaker: c, gift: { kind: 'item', id: 'starfruit_seed', qty: 1 }, body: THANKS,
        fullBody: 'Thank you for stopping the archer. Make room in your bag; I have a starfruit seed for you.',
        onCommit: () => { q.status = 'rewarded'; q.greeted = true; },
        onFull: () => { q.greeted = true; persist(scene); },
      });
    } else {
      MemoryStory.grantGiftDialog(scene, { speaker: c, body: WORRIED, onCommit: () => { q.greeted = true; } });
    }
    return true;
  }
  return { arm, tick, defeated, interact, WORRIED, THANKS, armAtMemories };
})();
