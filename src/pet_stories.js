// First companions wait for a clear screen (rendered with standard pet portraits
// / icons — no pixel-by-pixel canvas tinting), and carried eggs incubate off the
// shared Trail distance counter instead of a separate GPS tracker.
const PetStories = (() => {
  const BODIES = {
    chicken: 'The chicken settles down with a soft cluck. You have a little company now.',
    cow: 'The cow watches you with patient eyes. For a moment, neither of you needs to hurry.',
    cat: 'The cat brushes against your hand. You feel a soft purr beneath its fur.',
    dog: 'A wagging tail answers your outstretched hand. You are no longer travelling alone.',
    deer: 'The deer holds still beside you. You hardly dare breathe as its fear gives way to trust.',
    rabbit: 'A small nose twitches against your hand. The rabbit settles into the crook of your arm.',
    butterfly: 'Delicate wings pause beside you. Even something so small can make the world feel less empty.',
    crab: 'The crab raises a claw, then settles beside you. You choose to take that as a greeting.',
    horse: 'The horse lowers its head to your hand. The road ahead feels a little less lonely.',
    sea_turtle: 'The turtle rests quietly beside you. There is comfort in a companion who takes their time.',
    slime: 'The slime gives a gentle wobble. Whatever was hiding beneath its trembling, it seems to trust you now.',
  };

  function kindFor(id) {
    const item = ITEM_BY_ID[id];
    if (item) return item.kind === 'animal' ? item.base || id : null;
    return id !== 'npc' && !SpriteLayout.isSummoned(id) && SpriteLayout.creatureArt(id) ? id : null;
  }

  function queue(scene, id) {
    const kind = kindFor(id);
    if (!kind || scene.save.storySeen?.['pet:' + kind]) return false;
    const pending = scene.save.petStoriesPending = scene.save.petStoriesPending || [];
    if (pending.includes(kind)) return false;
    pending.push(kind);
    persistSave(scene.save);
    return true;
  }

  function petBadgeHTML(scene, kind) {
    const portrait = typeof CharacterPortraits !== 'undefined' ? CharacterPortraits.pet(kind) : null;
    if (portrait) {
      return `<div style="text-align:center;margin-bottom:8px"><img src="${portrait}" alt="" width="80" height="80" style="width:80px;height:80px;object-fit:contain;image-rendering:pixelated"></div>`;
    }
    return scene.iconSpanHTML ? `<div style="text-align:center;margin-bottom:8px">${scene.iconSpanHTML(kind, 64)}</div>` : '';
  }

  function drain(scene) {
    const pending = scene.save.petStoriesPending;
    if (!pending?.length || !MemoryStory.canRunBeat(scene, { syncGate: true })) return false;
    while (pending.length) {
      const kind = pending[0];
      if (!kindFor(kind) || scene.save.storySeen?.['pet:' + kind]) {
        pending.shift();
        persistSave(scene.save);
        continue;
      }
      const name = ITEM_BY_ID[kind]?.name || Combat.monster(kind)?.name
        || kind.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      const body = BODIES[kind] || BODIES[SpriteLayout.baseKind(kind)]
        || 'Your new companion settles beside you. You reach out slowly, and it stays.';
      if (!scene._storySplashOnce('pet:' + kind, {
        art: 'pet_story_clearing', title: 'Your first ' + name.toLowerCase(),
        body: petBadgeHTML(scene, kind) + body,
      })) return false;
      pending.shift();
      scene._storyRun = true;   // the story hold's run (app.js _storyHeld)
      persistSave(scene.save);
      return true;
    }
    return false;
  }

  // ── Trail-based egg incubation ──────────────────────────────────────────
  // Uses Trail.restoredMetres (save.trail.metres / prizes) instead of a
  // second GPS leg tracker. Legacy save[spec.progress] carries over smoothly.
  const EGG_METERS = typeof EGG_HATCH_METERS !== 'undefined' ? EGG_HATCH_METERS : 500;
  const isEgg = id => typeof EGG_HATCH_SPEC !== 'undefined' && !!EGG_HATCH_SPEC[id];

  function trailMetres(save) {
    if (!save?.trail) return 0;
    if (typeof Trail !== 'undefined' && Trail.restoredMetres) {
      return Trail.restoredMetres(save.trail, save.playerClass);
    }
    return Math.max(0, Number(save.trail.metres) || 0);
  }

  function eggProgress(save, id = 'egg') {
    if (!isEgg(id) || !save) return 0;
    const spec = EGG_HATCH_SPEC[id];
    if (!Inventory.count(save, id)) {
      if (save.eggHatchOrigin) delete save.eggHatchOrigin[id];
      return 0;
    }
    const nowM = trailMetres(save);
    const session = Number(save[spec.session]) || 0;
    const legacy = Number.isFinite(save[spec.progress]) ? Math.max(0, Math.min(EGG_METERS, save[spec.progress])) : 0;
    const origins = save.eggHatchOrigin ||= {};
    let origin = origins[id];
    if (!origin || origin.session !== session || !Number.isFinite(origin.startM)) {
      origin = origins[id] = { session, startM: nowM, baseM: legacy };
    }
    const walked = Math.max(0, nowM - origin.startM);
    return Math.min(EGG_METERS, Math.max(origin.baseM || 0, legacy) + walked);
  }

  function eggRemaining(save, id = 'egg') { return Math.ceil(EGG_METERS - eggProgress(save, id)); }
  function eggReady(save, id = 'egg') { return isEgg(id) && Inventory.count(save, id) > 0 && eggRemaining(save, id) === 0; }

  // Hatching reveals a wild baby; favourite food and catching are still required.
  function hatchEgg(save, rng = Math.random, location = { x: 0, y: 0, tx: 0, ty: 0 }, id = 'egg') {
    if (!isEgg(id) || !Inventory.count(save, id)) return { ok: false, reason: 'no_egg' };
    if (!eggReady(save, id)) return { ok: false, reason: 'not_ready' };
    const spec = EGG_HATCH_SPEC[id];
    const pets = (spec.babies || babyItems()).filter(pid => ITEM_BY_ID[pid]);
    if (!pets.length) return { ok: false, reason: 'no_pets' };
    const petId = pets[Math.min(pets.length - 1, Math.max(0, Math.floor(rng() * pets.length)))];
    const kind = ITEM_BY_ID[petId].base;
    const creature = { ...location, kind, id: `hatch_${Date.now()}_${Math.floor(Math.random() * 1e9)}`,
      pet: false, raised: true, born: Date.now(), favouriteFeeds: 0, shiny: spec.shiny };
    (save.wildAnimals ||= []).push(creature);
    Inventory.remove(save, id, 1);
    save[spec.progress] = 0;
    const nextSession = (Number(save[spec.session]) || 0) + 1;
    save[spec.session] = nextSession;
    if (Inventory.count(save, id) > 0) {
      (save.eggHatchOrigin ||= {})[id] = { session: nextSession, startM: trailMetres(save), baseM: 0 };
    } else if (save.eggHatchOrigin) {
      delete save.eggHatchOrigin[id];
    }
    return { ok: true, petId, creature };
  }

  // Compatibility bridge until central integration retires global EggHatch hooks.
  const eggApi = {
    METERS: EGG_METERS, isEgg, progress: eggProgress, remaining: eggRemaining, ready: eggReady, hatch: hatchEgg,
    track: () => ({ tracker: null, added: 0, changed: false }),
    trackAll: () => ({ tracker: null, changed: false }),
  };
  if (typeof globalThis !== 'undefined') globalThis.EggHatch = eggApi;

  return { kindFor, queue, drain, petBadgeHTML, EGG_METERS, isEgg, eggProgress, eggRemaining, eggReady, hatchEgg };
})();
