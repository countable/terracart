// Stable world candidates; distance, daylight and tutorial state only hide them.
(function (root) {
  'use strict';
  const rows = () => root.EnemyRoster.ROWS;
  // Surface foes own their night threshold. Ghost dusk is a separate haunt
  // rule, so retuning ghosts cannot move ordinary foes between day and night.
  const SURFACE_NIGHT_DAYLIGHT = 0.25;
  // util.js's fnv1a / hash01, read at call time (util.js loads after this).
  const hash = value => fnv1a(value);
  const roll = key => hash01(key);
  // Ambient encounters and grove residents own stable concealment draws.
  const CONCEALMENT = {
    skeleton: { hidden: .25 }, skeleton_soldier: { hidden: .25 }, zombie: { hidden: .25 },
    spider: { hidden: .3 }, poison_spider: { hidden: .3 },
    bat: { stealthy: .25 }, vampire_bat: { stealthy: .25 }, goblin_trapper: { stealthy: .25 },
  };
  function concealment(kind, id, theme) {
    const base = root.EnemyRoster.get(kind)?.variantOf || kind;
    if (['ordered_graves', 'overgrown_graves'].includes(theme)
        && ['skeleton', 'skeleton_soldier', 'zombie'].includes(base)) return { hidden: true };
    const row = CONCEALMENT[base];
    if (!row) return {};
    const r = roll(id + ':concealment');
    if (r < (row.hidden || 0)) return { hidden: true };
    if (r < (row.hidden || 0) + (row.stealthy || 0)) return { stealthy: true };
    return {};
  }
  function pick(weighted, r) {
    return weightedPickAt(weighted, item => item.weight, r)?.row || null;
  }
  // Public pool query delegates to the same habitat selector as generation.
  function surfaceRows(type, context) {
    const terrain = root.SpawnPipeline.terrainName(type);
    return root.HabitatSpawns.densityRows('Terrain:' + terrain, null, null, context?.beach)
      .filter(row => row.category === 'enemy').map(row => root.EnemyRoster.get(row.kind)).filter(Boolean);
  }
  // ── THE SAFE AREA: ONLY WEAK FOES LIVE NEAR HOME ─────────────────────────
  // A surface foe too strong for its distance from Home is simply NOT THERE
  // for this player — a wild seat, a park plant, a ruin's or a zone's guard
  // alike. Never weakened, never turned into something else (a fort by Home
  // held by slimes read as a bug; so did a softened goblin): the world's foe
  // stands on its seat for everyone, and near Home it is hidden for you. The
  // early-area NPC says so ("only weak monsters live here").
  //   HOW STRONG MAY A FOE BE HERE? The strongest tier the distance band in
  // EnemyRoster.SURFACE_TIERS gives any weight (T1 inside 250 m, T2 to 750 m,
  // T3 beyond), and no closer than its own row's surface minDistance (a Giant
  // Skeleton waits for 1500 m). Distance is from the FROZEN starter anchor —
  // the bands' own origin — to where the foe was GENERATED (its seat, or its
  // ruin), so a foe that chases you home does not vanish mid-fight.
  // Safe area around Home: on Casual & Adventure, 0–100m is an enemy-free
  // sanctuary (except exempted ambient wildlife/pests & golden drake), and
  // 100–250m demotes hostile foes to slimes / mini slimes / goblin runts.
  // On Hard (Aaarrrggghhh), there is no enemy-free sanctuary at all: 0–100m
  // uses demoted slimes / goblin runts, and 100m+ uses the regular world bands.
  const HOME_SANCTUARY_RADIUS_M = 100;
  const DEMOTE_EXEMPT_KINDS = new Set(['crow', 'raven', 'chicken', 'deer', 'golden_drake']);
  const DEMOTE_SMALL_KINDS = new Set(['mini_spider', 'rat', 'bat', 'bee', 'gull', 'storm_gull', 'gremling', 'spook']);
  const DEMOTE_HUMANOID_RE = /(goblin|orc|thief|pirate|skeleton|zombie|farmer|club|spear|archer|bomb|brute|minotaur|necromancer|dryad|lich|ogre|troll|bugbear|reaper|mage|judge|witch|fiend|succubus|demon)/;
  function isHardMode(scene) {
    if (!root.Difficulty) return false;
    return scene?.save?.mode ? root.Difficulty.of(scene.save).id === root.Difficulty.HARD : !!root.Difficulty.isHard?.();
  }
  function tierOf(kind) {
    const m = root.Combat && root.Combat.monster ? root.Combat.monster(kind) : null;
    const t = m && m.tier != null ? m.tier : root.EnemyRoster.get(kind)?.tier;
    return Number.isFinite(t) ? t : null;
  }
  function maxTierAt(distM) {
    const bands = root.EnemyRoster.SURFACE_TIERS;
    const band = bands.find(b => distM >= b.minDistance && (b.maxDistance == null || distM < b.maxDistance));
    if (!band) return Infinity;
    return Math.max(...Object.keys(band.tierWeights).filter(t => band.tierWeights[t] > 0).map(Number));
  }
  function allowedAt(kind, distM) {
    const tier = tierOf(kind);
    if (tier == null) return true;                 // not a ranked foe: never too strong
    if (tier > maxTierAt(distM)) return false;
    const min = root.EnemyRoster.get(kind)?.surface?.minDistance || 0;
    return distM >= min;
  }
  // May a foe of `kind` generated `distM` from Home live there? (No Home
  // known → yes: nothing to measure a safe area from.)
  function homeAllows(kind, distM) {
    return !Number.isFinite(distM) || allowedAt(kind, distM);
  }
  function homeAnchor(scene) {
    const home = scene?._starterTrailAnchor?.() || HomeArea.startPosition(scene);
    return home && Number.isFinite(home.x) && Number.isFinite(home.y) ? home : null;
  }
  // The first Home circle admits chickens (after guided lessons) and weak
  // pests (crows, ravens, and one wild deer). This is a per-player overlay:
  // generated identities, positions and RNG stay intact. A deer the hard-mode
  // pump DISPATCHED at the garden (`pest_deer_` ids, scene_creatures.js) takes
  // the slot over any other: it was sent for the crops, and hiding it left
  // Home's garden with no raider at all.
  const HOME_FAUNA_RADIUS_M = root.EnemyRoster.SURFACE_TIERS[0].maxDistance;
  function homeFaunaAnchor(scene) {
    return (scene?.depth || 0) === 0 ? homeAnchor(scene) : null;
  }
  function homeFaunaSubject(c) {
    return !!c && c.kind !== 'npc' && !root.Combat.isTame(c)
      && !root.SpriteLayout.isSummoned(c.kind) && root.SpriteLayout.creatureWanders(c.kind)
      && (!root.Combat.isEnemyKind(c.kind) || root.SpriteLayout.creatureBehaviour(c.kind)?.animal);
  }
  function inHomeFaunaCircle(anchor, x, y) {
    return !!anchor && Math.hypot(x - anchor.x, y - anchor.y) <= HOME_FAUNA_RADIUS_M;
  }
  function liveHomeDeer(scene, c, anchor, caught) {
    return homeFaunaSubject(c) && root.SpriteLayout.baseKind(c.kind) === 'deer'
      && !caught.has(c.id) && !(c._hp <= 0) && !(c.hp <= 0)
      && inHomeFaunaCircle(anchor, c.x, c.y);
  }
  function homeFaunaAllows(scene, c, x = c?.x, y = c?.y) {
    if (root.HomeVariant) {
      const explicitPos = arguments.length >= 3;
      const hvOk = explicitPos ? root.HomeVariant.allows(scene, c, x, y) : root.HomeVariant.allows(scene, c);
      if (!hvOk) return false;
    }
    if (!homeFaunaSubject(c) || root.RareEncounters?.isEncounter(c)) return true;
    const anchor = homeFaunaAnchor(scene);
    if (!inHomeFaunaCircle(anchor, x, y)) return true;
    const kind = root.SpriteLayout.baseKind(c.kind);
    // The authored chicken enters after the guided lessons. Incidental birds
    // wait too, so a biome roll cannot introduce catching ahead of that beat.
    const lessons = root.Difficulty?.get?.().tutorial && typeof Quests !== 'undefined'
      && !Quests.starterAllDone(scene.save);
    return (kind === 'chicken' && !lessons)
      || kind === 'crow' || kind === 'raven'
      || (kind === 'deer' && c.id === scene._homeFaunaDeerId);
  }
  // Keep the deer candidate references while tile membership is unchanged.
  // Runtime additions append, removals change length/array, and species are
  // immutable after spawn. Explicit forced refresh also supports authored
  // edits to existing slots; discarded-mask replacement invalidates policy.
  // Their positions, health and ownership remain live: a moving/dead/tamed
  // incumbent must release its slot immediately, and an entering pest wins.
  // Full refreshes initialize eligibility after spawning or Home changes;
  // ordinary simulation asks only active bodies and uses its slow far-seat
  // clock, rather than rechecking every loaded animal every frame.
  function refreshHomeFauna(scene, force = true) {
    root.HomeVariant?.refresh(scene);
    const anchor = homeFaunaAnchor(scene), caughtArray = scene.save?.caught || [];
    const entries = [...root.WorldGen.tileCache.values()];
    const variantAnchor = root.HomeVariant?.anchor(scene);
    const previous = scene._homeFaunaState;
    const unchanged = previous && previous.x === anchor?.x && previous.y === anchor?.y
      && previous.variantX === variantAnchor?.x && previous.variantY === variantAnchor?.y
      && previous.caught === caughtArray && previous.caughtLength === caughtArray.length
      && previous.entries.length === entries.length
      && entries.every((entry, i) => previous.entries[i] === entry
        && root.SpawnPipeline.sameArrayStamp(previous.stamps[i], entry.creatures)
        && previous.discarded[i] === entry.variantDiscarded);
    const rebuild = force || !unchanged;
    const caught = rebuild ? new Set(caughtArray) : previous.caughtSet;
    const candidates = rebuild ? [] : previous.candidates;
    const bodies = rebuild ? [] : null;
    if (rebuild) {
      for (const entry of entries) for (const c of entry.creatures || []) {
        bodies.push(c);
        if (root.SpriteLayout.baseKind(c.kind) === 'deer') candidates.push(c);
      }
    }
    let deer = null, retained = null, pest = null;
    for (const c of candidates) {
      if (!liveHomeDeer(scene, c, anchor, caught)) continue;
      if (c.id === scene._homeFaunaDeerId) retained = c;
      if (String(c.id).startsWith('pest_deer_') && (!pest || String(c.id) < String(pest.id))) pest = c;
      if (!deer || String(c.id) < String(deer.id)) deer = c;
    }
    deer = (retained && String(retained.id).startsWith('pest_deer_') ? retained : pest) || retained || deer;
    scene._homeFaunaDeerId = deer?.id || null;
    if (rebuild) {
      scene._homeFaunaState = { x: anchor?.x, y: anchor?.y, variantX: variantAnchor?.x, variantY: variantAnchor?.y, caught: caughtArray,
        caughtLength: caughtArray.length, caughtSet: caught, candidates, entries,
        stamps: entries.map(e => root.SpawnPipeline.arrayStamp(e.creatures)),
        discarded: entries.map(e => e.variantDiscarded), deer };
      for (const c of bodies) {
        if (homeFaunaSubject(c) || c._homeFaunaInactive || (c._habitatSpawn && !c._surfaceSpawn)) surfaceActive(scene, c);
      }
    } else if (deer !== previous.deer) {
      // A slot change also affects a frozen previous resident, so stamp both
      // ends now rather than waiting for their next simulation/render query.
      const old = previous.deer;
      previous.deer = deer;
      if (old) surfaceActive(scene, old);
      if (deer) surfaceActive(scene, deer);
    }
    return scene._homeFaunaDeerId;
  }
  function isSanctuaryExempt(scene, creature, kind) {
    if (!creature || !kind) return true;
    if (DEMOTE_EXEMPT_KINDS.has(kind)) return true;
    if (homeFaunaSubject(creature) && (kind === 'crow' || kind === 'raven' || kind === 'chicken' || kind === 'deer')) return true;
    if (root.RareEncounters?.isEncounter?.(creature) || creature._starterRare || creature.boss) return true;
    if (creature.castle && scene?.save && root.Houses?.citadelBattleActive?.(scene.save, creature.castle)) return true;
    if (!root.EnemyRoster.get(kind)) return true;
    return false;
  }
  function homeDemoteKind(kind, distM, sceneOrOpts, creature) {
    const scene = sceneOrOpts && 'save' in sceneOrOpts ? sceneOrOpts : sceneOrOpts?.scene;
    const hard = sceneOrOpts && typeof sceneOrOpts.hard === 'boolean' ? sceneOrOpts.hard : isHardMode(scene);
    const baseKind = creature?._baseKind || kind;
    if (!baseKind || !Number.isFinite(distM)) return baseKind;
    if (DEMOTE_EXEMPT_KINDS.has(baseKind) || baseKind === 'slime' || baseKind === 'mini_slime' || baseKind === 'goblin_runt') return baseKind;
    if (creature && isSanctuaryExempt(scene, creature, baseKind)) return baseKind;
    if (!root.EnemyRoster.get(baseKind)) return baseKind;
    const inDemoteBand = hard
      ? distM < HOME_SANCTUARY_RADIUS_M
      : distM >= HOME_SANCTUARY_RADIUS_M && distM < HOME_FAUNA_RADIUS_M;
    if (!inDemoteBand) return baseKind;
    if (creature?.lair || creature?._featureHome || DEMOTE_HUMANOID_RE.test(baseKind)) return 'goblin_runt';
    if (baseKind.startsWith('mini_') || DEMOTE_SMALL_KINDS.has(baseKind)) return 'mini_slime';
    return 'slime';
  }
  function applyHomeDemotion(scene, creature, distM) {
    if (!creature) return;
    const baseKind = creature._baseKind || creature.kind;
    const target = (scene?.depth || 0) === 0 && Number.isFinite(distM)
      ? homeDemoteKind(baseKind, distM, scene, creature)
      : baseKind;
    if (target !== creature.kind) {
      if (!creature._baseKind) creature._baseKind = creature.kind;
      creature.kind = target;
      delete creature._renderAppearance;
      if (Number.isFinite(creature._hp) && root.Combat?.maxHp) {
        creature._hp = Math.min(creature._hp, root.Combat.maxHp(creature));
      }
    } else if (creature._baseKind && target === creature._baseKind) {
      creature.kind = creature._baseKind;
      delete creature._baseKind;
      delete creature._renderAppearance;
    }
  }
  // Permanent player-geography eligibility, separate from temporary daylight
  // and overlay visibility. Temple census reads this before activation.
  function creatureHomeAllows(creature, distance, scene = null) {
    // A rare visit encounter ignores the Home bands (owner, Nov 2026): it is
    // a once-per-visit event, so hiding it near Home meant never seeing it.
    if (root.RareEncounters?.isEncounter(creature)) return true;
    const origKind = creature?._baseKind || creature?.kind;
    if (scene && !isHardMode(scene) && Number.isFinite(distance) && distance < HOME_SANCTUARY_RADIUS_M
        && !isSanctuaryExempt(scene, creature, origKind)) {
      return false;
    }
    const row = root.EnemyRoster.get(creature.kind);
    const declaration = root.HabitatSpawns?.enemyDeclaration(creature);
    const lastBand = root.EnemyRoster.SURFACE_TIERS[root.EnemyRoster.SURFACE_TIERS.length - 1];
    // This exception belongs to a declared signature, not the enemy kind.
    const distantSignature = declaration?.signature && !row?.retired && distance >= lastBand.minDistance;
    return distantSignature ? distance >= (row?.surface?.minDistance || 0) : homeAllows(creature.kind, distance);
  }
  // Feature populations retain their original Home policy independently of
  // whether their AI guards a building or roams from its encounter anchor.
  function anchoredHome(creature) {
    if (creature?._featureHome) return creature._featureHome;
    return !creature?._surfaceSpawn && creature?.lair
      ? { x: creature.lairX, y: creature.lairY, quiet: true, castle: creature.castle } : null;
  }
  function homeEligible(scene, creature) {
    const at = creature?._surfaceSpawn;
    const feature = anchoredHome(creature);
    if (!at && !feature) return true;
    if (feature?.castle && scene?.save && root.Houses?.citadelBattleActive(scene.save, feature.castle)) {
      applyHomeDemotion(scene, creature, NaN);
      return true;
    }
    const anchor = homeAnchor(scene);
    const pt = feature || at;
    const distM = anchor && Number.isFinite(pt?.x) && Number.isFinite(pt?.y)
      ? Math.hypot(pt.x - anchor.x, pt.y - anchor.y) : NaN;
    applyHomeDemotion(scene, creature, distM);
    if (feature?.quiet) {
      const quietM = root.Difficulty?.get?.().quietHomeM || 0;
      if (quietM > 0 && creature.kind !== 'slime' && Number.isFinite(distM) && distM < quietM) return false;
    }
    if (!anchor || !Number.isFinite(distM)) return true;
    if (feature) {
      if (!isHardMode(scene) && distM < HOME_SANCTUARY_RADIUS_M
          && !isSanctuaryExempt(scene, creature, creature._baseKind || creature.kind)) {
        return false;
      }
      return homeAllows(creature.kind, distM);
    }
    return creatureHomeAllows(creature, distM, scene);
  }
  // Is this SURFACE FOE here for this player? One lane, several reasons, all
  // per-player overlays that HIDE a generated foe and never re-roll it: the
  // SAFE AREA (homeAllows, above — every surface foe), then
  //   a roster spawn (`_surfaceSpawn`) — night-only rows by day, the pest
  //     amnesty;
  //   a garrison guard (`lair`, lairs.js / zone guards) — the QUIET HOME
  //     (Difficulty quietHomeM): easy holds only plain slimes within this
  //     radius of the starting GPS fix. Measure from the ruin (lairX/lairY)
  //     so a guard that chases the player into the area stays visible.
  // Stamps `_surfaceInactive`, which the draw, the AI and Combat.isEnemy read.
  // Traffic at dusk suppresses generated ambient residents at their fixed
  // seats. It spends no replacement budget and never moves them elsewhere.
  function busyRoadAllows(scene, creature) {
    const at = creature?._habitatSpawn || creature?._surfaceSpawn;
    if (!at || creature.lair || creature._featureHome || creature.summoned
        || root.Combat?.isTame(creature)) return true;
    if (!root.Lighting || root.Lighting.daylight(scene, Date.now()) >= SURFACE_NIGHT_DAYLIGHT) return true;
    const WG = root.WorldGen, entry = WG.tileCache.get(WG.tileKey(at.tx, at.ty));
    if (entry?.cellsPerEdge && entry.roadClass)
      return !WG.inMajorBuffer(entry.roadClass, entry.cellsPerEdge, at.cx, at.cy);
    const cell = scene?.cellAt?.(at.x, at.y);
    return !cell || !(cell.roadClass & WG.ROAD_CLASS_MAJOR_BUFFER);
  }
  // THE MODE'S HEADCOUNT (Difficulty enemyCountMul — Casual shows half): is
  // this generated foe one this player meets? A stable per-id roll, so the
  // world's population is the same for everyone and a smaller mode sees a
  // subset of it, never a reroll. Lair guards are capped by lairGuardMax
  // instead; rare encounters, summons, pets and non-hostile kinds always show.
  function modeShowsEnemy(creature, profile = root.Difficulty?.get?.()) {
    const share = profile?.enemyCountMul ?? 1;
    if (!(share < 1) || !creature?.id) return true;
    if (creature.lair || creature.summoned || root.Combat?.isTame?.(creature)) return true;
    if (root.RareEncounters?.isEncounter?.(creature) || creature._starterRare || creature.kind === 'golden_drake') return true;
    if (homeFaunaSubject(creature) && DEMOTE_EXEMPT_KINDS.has(root.SpriteLayout.baseKind(creature.kind))) return true;
    if (!root.Combat?.isEnemyKind?.(creature.kind)) return true;
    return roll(creature.id + ':headcount') < share;
  }
  function isSurfaceResident(creature) {
    return !!(creature?._surfaceSpawn || creature?._habitatSpawn || creature?.lair);
  }
  const OVERLAY_FLAGS = ['_homeFaunaInactive', '_busyRoadInactive', '_rareVisibilityInactive'];
  function surfaceActive(scene, creature) {
    if (!creature) return true;
    // Remove only this overlay's stamp before recomputing other policies.
    // A pre-existing inactive reason survives leaving Home or entering a cave.
    if (OVERLAY_FLAGS.some(flag => creature[flag])) {
      creature._surfaceInactive = creature._surfaceInactiveBase;
      delete creature._surfaceInactiveBase;
      for (const flag of OVERLAY_FLAGS) delete creature[flag];
    }
    if (creature._headcountInactive) {
      creature._surfaceInactive = creature._surfaceInactiveBeforeHeadcount;
      delete creature._surfaceInactiveBeforeHeadcount;
      delete creature._headcountInactive;
    }
    if (!modeShowsEnemy(creature)) {
      creature._surfaceInactiveBeforeHeadcount = creature._surfaceInactive;
      creature._headcountInactive = true;
      creature._surfaceInactive = true;
      return false;
    }
    const active = surfaceEnemyActive(scene, creature);
    const hide = flag => {
      creature._surfaceInactiveBase = creature._surfaceInactive;
      creature[flag] = true;
      creature._surfaceInactive = true;
      return false;
    };
    if (!homeFaunaAllows(scene, creature)) return hide('_homeFaunaInactive');
    if (!busyRoadAllows(scene, creature)) return hide('_busyRoadInactive');
    if (root.RareEncounters?.isEncounter(creature) && !root.RareEncounters.eligible(scene, creature))
      return hide('_rareVisibilityInactive');
    return active && !creature._surfaceInactive;
  }
  function surfaceEnemyActive(scene, creature) {
    const at = creature?._surfaceSpawn;
    const feature = anchoredHome(creature);
    if (!at && !feature) return true;
    // A bush ambusher past this mode's share (EnvironmentalPopulations
    // bushAmbushVisible) is not here for this player: hidden, never rerolled.
    if (!(root.EnvironmentalPopulations?.bushAmbushVisible?.(creature, root.Difficulty?.get?.()) ?? true)) {
      creature._surfaceInactive = true;
      return false;
    }
    let active = true;
    const anchor = homeAnchor(scene);
    if (feature) {
      active = homeEligible(scene, creature);
      // A night-only street resident (StreetVariants.STREET_HORDES `night`:
      // the bat swarm) keeps the surface's own night threshold.
      if (active && creature._nightOnly)
        active = !!root.Lighting && root.Lighting.daylight(scene, Date.now()) < SURFACE_NIGHT_DAYLIGHT;
      creature._surfaceInactive = !active;
      return active;
    }
    const habitatKind = creature._baseKind || creature.kind;
    const row = root.EnemyRoster.get(habitatKind);
    const declaration = root.HabitatSpawns?.enemyDeclaration(creature);
    const habitat = row?.surface || declaration;
    active = !!habitat;
    const distM = anchor && Number.isFinite(at?.x) && Number.isFinite(at?.y)
      ? Math.hypot(at.x - anchor.x, at.y - anchor.y) : NaN;
    applyHomeDemotion(scene, creature, distM);
    if (active && anchor && Number.isFinite(distM)) active = creatureHomeAllows(creature, distM, scene);
    if (active && habitat.time === 'night') {
      active = !!root.Lighting && root.Lighting.daylight(scene, Date.now()) < SURFACE_NIGHT_DAYLIGHT;
    }
    if (active && scene._pestFreeZone) active = !scene._pestFreeZone(at.tx, at.ty)?.has(at.cx, at.cy);
    creature._surfaceInactive = !active;
    return active;
  }
  function caveRows(depth, context) {
    const floorHabitat = root.WorldGen.floorProfile(depth).enemyHabitat;
    if (floorHabitat) context = { kinds: root.EnemyHabitats.FAMILIES[floorHabitat] };
    // A signature-only row joins a cave bag only where the floor's own
    // habitat family names it (the sewer's moss and mini slimes).
    return rows().filter(row => !row.retired && (!row.signatureOnly || !!floorHabitat) && row.cave && row.attackType !== 'touch'
      && depth >= row.cave.minDepth && (row.cave.maxDepth == null || depth <= row.cave.maxDepth)
      && (row.cave.depthRule !== 'even' || depth % 2 === 0)
      && (!context || context.kinds.includes(row.id))
      && (depth >= root.WorldGen.LAVA_DEPTH || !['red_demon', 'purple_demon', 'armoured_demon', 'fiend', 'succubus', 'hell_brute'].includes(row.id))
      && (row.id !== 'red_dragon' || floorHabitat === 'dragon'));
  }
  function caveKind(depth, r, context) {
    const eligible = caveRows(depth, context);
    const weights = root.EnemyHabitats.FAMILY_WEIGHTS[root.WorldGen.floorProfile(depth).enemyHabitat];
    return pick(eligible.map(row => ({ row, weight: weights?.[row.id] ?? row.cave.weight })), r)?.id || null;
  }
  // A floor row's own creatureRate (the sewer's teeming vermin) wins over
  // the depth formula.
  const caveDensityRate = depth => root.WorldGen.floorProfile(depth).creatureRate
    ?? Math.min(7.84, 2.94 + .49 * Math.max(0, depth - 1));
  function caveDensityRows(depth, context) {
    const eligible = caveRows(depth, context);
    const weights = root.EnemyHabitats.FAMILY_WEIGHTS[root.WorldGen.floorProfile(depth).enemyHabitat];
    const weight = row => Math.max(0, weights?.[row.id] ?? row.cave.weight);
    const total = eligible.reduce((sum, row) => sum + weight(row), 0);
    return total ? eligible.map(row => ({ kind: row.id, per1000: caveDensityRate(depth) * weight(row) / total })) : [];
  }
  function surfaceId(tx, ty, cx, cy) { return root.WorldGen.cellId('enemy', tx, ty, cx, cy); }
  function caveId(depth, tx, ty, cx, cy) { return root.WorldGen.cellId(`enemy_cave_${depth}`, tx, ty, cx, cy); }
  // WORLD-SHARED IDS: is this creature the SAME creature, under the same id,
  // on every device with the same tile data, so another player's hit, kill
  // or "it's dead" may be applied to it (multiplayer.js)? A positive mark,
  // stamped where world-derived creatures are made (the tile spawn passes,
  // lair garrisons, a shared summoner's summons, hive bees, nest fauna, a
  // bone cache's skeleton, a revealed mimic). Anything minted off a clock,
  // Math.random or a per-device serial (ghosts, the fished slime, pest deer,
  // guild bounty foes, dev spawns, story encounters, a split slime's halves,
  // whose `${root}_s${n}` counts per device) is never marked, so never shared.
  // A CITADEL guard (`castle`) is shared only while `save` holds that
  // castle's battle live (Houses.citadelBattleActive): its defeat expires
  // with the battle (_expireCitadelBattles), and battles are shared with one
  // start (Houses.adoptCitadelBattle), so every participant's save undoes the
  // same deaths at the same instant. Without a save, or after the battle, a
  // guard is never shared — another player's kill must not become a
  // permanent death here. multiplayer.js also checks the SENDER fights the
  // same battle (its `battle` frames) before it lets a hit or a death land.
  // SHARED_ID_RE is the wire's id charset (mirrored in server/index.js).
  // Keep authored cave delimiters valid so saved defeat IDs need no migration.
  const SHARED_ID_RE = /^[A-Za-z0-9_:.%|,\/-]{1,96}$/;
  function markShared(c, on = true) { if (c && on) c._sharedId = true; return c; }
  function isSharedId(c, save = null) {
    if (root.RareEncounters?.isEncounter(c)) return false;
    if (!c || c._sharedId !== true || typeof c.id !== 'string' || !SHARED_ID_RE.test(c.id)) return false;
    // The original body becomes one private half; exclude the entire species.
    if (root.EnemyRoster.get(c._baseKind || c.kind)?.ability?.type === 'split') return false;
    // A BOSS's piece (`boss` — the serpent's key, scene_boss.js) likewise
    // only while that save holds its fight live (BossEncounters).
    if (c.boss) return !!save && typeof BossEncounters !== 'undefined'
      && BossEncounters.active(save, root.EnemyRoster.get(c._baseKind || c.kind)?.boss, c.boss);
    return !c.castle || (!!save && !!root.Houses?.citadelBattleActive(save, c.castle));
  }
  // AN ELITE, OR NOT: an eligible kind at the world's elite rate (off the
  // stable id), never within ELITE_STAIR_CLEAR_CELLS of one of the tile's
  // GENERATED staircases, so whoever comes up or down a stair meets the
  // level's plain foes first. Generated stairs only (a player's own home
  // stair is theirs alone), so every player meets the same elites, and no
  // extra draw: a seat by the stairs keeps its foe, plain. The one predicate
  // every spawner that rolls elites asks (a GROUP's authored elite aside).
  const ELITE_STAIR_CLEAR_CELLS = 8;
  function rollsElite(entry, kind, id, x, y, cellM) {
    if (!root.EnemyRoster.get(kind)?.eliteEligible || !isShiny(id, SHINY_RATE.monster)) return false;
    const clearM = ELITE_STAIR_CLEAR_CELLS * cellM;
    return !(entry.genObjects || entry.objects || []).some(o => o.kind === 'staircase' && !o._synthetic
      && Math.hypot(o.x - x, o.y - y) <= clearM);
  }
  const caveContextAt = (entry, tx, ty, cx, cy, depth) => root.EnemyHabitats.caveAt(entry, tx, ty, cx, cy, depth);
  // Constant ambient pressure on Aaarrrggghhh mode (Difficulty ambientSpawnMs /
  // ambientSpawnCap): periodically spawns a biome/tier-appropriate enemy at the
  // viewport edge when nearby living enemies are below cap.
  function ambientSpawnStep(scene, dt, rng = Math.random) {
    const prof = root.Difficulty?.of?.(scene?.save);
    if (!prof?.ambientSpawnMs || !(prof.ambientSpawnCap > 0)) return null;
    if (!scene.save || !scene.playerM || !(dt > 0) || !Number.isFinite(dt)) return null;
    if (typeof document !== 'undefined' && document.hidden) return null;
    if (scene._dialogOpen?.() || scene.activeInterior?.() || scene.isTooFast?.() || root.Combat?.playerDowned?.(scene.save.energy)) return null;
    const depth = scene.depth || 0;
    if (typeof WorldGen !== 'undefined' && (depth === WorldGen.ARENA_DEPTH || depth === WorldGen.SKY_DEPTH)) return null;
    const state = scene._ambientSpawn ||= { elapsedMs: 0, serial: 0, depth, nonce: Date.now().toString(36) };
    if (!state.nonce) state.nonce = Date.now().toString(36);
    if (state.depth !== depth) { state.elapsedMs = 0; state.depth = depth; }
    state.elapsedMs += Math.min(100, dt * 1000);
    if (state.elapsedMs < prof.ambientSpawnMs) return null;
    state.elapsedMs = 0;

    const WG = root.WorldGen;
    const cellM = scene.cellM, tileEdgeM = scene.tileEdgeM || scene.cellsPerTile * cellM;
    if (!WG || !(cellM > 0) || !(tileEdgeM > 0)) return null;
    const p = typeof root.playerWorldM === 'function' ? root.playerWorldM(scene) : scene.playerM;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    if (depth === 0 && !isHardMode(scene) && root.HomeVariant?.contains?.(scene, p.x, p.y)) return null;

    const caught = new Set(scene.save.caught || []);
    const capR2 = Math.pow(16 * cellM, 2);
    const despawnR2 = Math.pow(28 * cellM, 2);
    const ptx = Math.floor(p.x / tileEdgeM), pty = Math.floor(p.y / tileEdgeM);
    let nearby = 0;
    for (let dty = -1; dty <= 1; dty++) {
      for (let dtx = -1; dtx <= 1; dtx++) {
        const te = WG.tileCache.get(WG.tileKey(ptx + dtx, pty + dty));
        const list = te?.creatures;
        if (!list) continue;
        for (let ci = list.length - 1; ci >= 0; ci--) {
          const c = list[ci];
          if (!c || c._spent || caught.has(c.id) || (c._hp ?? 1) <= 0) continue;
          if ((c.depth || 0) !== depth || !root.Combat?.isEnemy?.(c)) continue;
          const dx = c.x - p.x, dy = c.y - p.y;
          const d2 = dx * dx + dy * dy;
          if (c._ambient && d2 > despawnR2) {
            list.splice(ci, 1);
            continue;
          }
          if (d2 <= capR2) nearby++;
        }
      }
    }
    if (nearby >= prof.ambientSpawnCap) return null;

    const anchor = homeAnchor(scene);
    const halfCells = Math.max(3.5, (typeof VIEW_CELLS !== 'undefined' ? VIEW_CELLS : 11) / (2 * (scene.mapZoom || 1)) + 0.5);
    const baseAngle = rng() * Math.PI * 2;
    const tries = 16;
    for (let i = 0; i < tries; i++) {
      const ang = baseAngle + (i * Math.PI * 2) / tries;
      const wx = p.x + Math.cos(ang) * halfCells * cellM;
      const wy = p.y + Math.sin(ang) * halfCells * cellM;
      if (depth === 0 && !isHardMode(scene) && root.HomeVariant?.contains?.(scene, wx, wy)) continue;
      if (scene._cellBlocked?.(wx, wy)) continue;
      const tx = Math.floor(wx / tileEdgeM), ty = Math.floor(wy / tileEdgeM);
      const entry = WG.tileCache.get(WG.tileKey(tx, ty));
      if (!entry?._spawned || !entry.grid || entry.status !== 'ready' || (entry.depth || 0) !== depth) continue;
      const N = entry.cellsPerEdge;
      if (!(N > 0)) continue;
      // Tile rows can use a different grid density from the scene's current
      // row. Convert through this entry's own cell size; using scene.cellM here
      // seats ambient foes kilometres away at high-latitude row transitions.
      const entryCellM = tileEdgeM / N;
      const lix = Math.floor((wx - tx * tileEdgeM) / entryCellM), liy = Math.floor((wy - ty * tileEdgeM) / entryCellM);
      if (lix < 0 || liy < 0 || lix >= N || liy >= N) continue;
      const genGrid = entry.baseGrid || entry.grid;
      const spawnOpts = entry._spawnOpts || WG.spawnOptsOf?.(entry);
      const distHome = anchor ? Math.hypot(wx - anchor.x, wy - anchor.y) : Infinity;
      let kind = null;
      if (depth === 0) {
        const isNight = !!(scene._isNight ? scene._isNight() : false);
        const candidates = surfaceRows(genGrid[liy * N + lix], { beach: entry.scenic?.shore?.mask || entry.scenic?.shore })
          .filter(r => homeAllows(r.id, distHome) && (r.time !== 'night' || isNight));
        kind = candidates.length ? candidates[Math.floor(rng() * candidates.length)].id : 'slime';
        kind = homeDemoteKind(kind, distHome, scene);
        if (!homeAllows(kind, distHome)) continue;
      } else {
        kind = caveKind(depth, caveContextAt(entry, tx, ty, lix, liy, depth), rng()) || 'slime';
      }
      const cx = tx * tileEdgeM + (lix + 0.5) * entryCellM;
      const cy = ty * tileEdgeM + (liy + 0.5) * entryCellM;
      if (!root.CreatureSpawns.canPlaceAt(scene, entry, cx, cy, kind, { overrides: spawnOpts })) continue;
      const id = `ambient_${depth}_${state.nonce}_${++state.serial}`;
      const foe = WG.makeCreature(kind, cx, cy, id, { depth, _ambient: true, _provoked: true, shiny: false });
      applyHomeDemotion(scene, foe, distHome);
      (entry.creatures ||= []).push(foe);
      return foe;
    }
    return null;
  }

  const api = { CONCEALMENT, concealment, HOME_SANCTUARY_RADIUS_M, HOME_FAUNA_RADIUS_M, homeAnchor, homeFaunaSubject, homeFaunaAllows, refreshHomeFauna, caveContextAt, SURFACE_NIGHT_DAYLIGHT, hash, roll, surfaceRows, surfaceActive, modeShowsEnemy, busyRoadAllows, isSurfaceResident, homeEligible, homeDemoteKind, applyHomeDemotion, maxTierAt, homeAllows, caveRows, caveKind, caveDensityRate, caveDensityRows, surfaceId, caveId, SHARED_ID_RE, markShared, isSharedId, ELITE_STAIR_CLEAR_CELLS, rollsElite, ambientSpawnStep };
  root.EnemySpawns = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
