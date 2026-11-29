// Conditions count foreground gameplay time, never wall-clock/offline time.
(function (root) {
  'use strict';
  // THE ONE TABLE OF STATUS EFFECTS. Each row is the player's own condition
  // (apply / tick below, off the save) AND, for a row a foe can carry, the
  // foe's (combat.js ignite / burnTick read `burning` live), so the two can
  // never burn at different rates. The row also owns how it LOOKS — `tint`
  // multiplies the afflicted body (app.js player tint, render.js creature
  // tint; a burn flickers, a poison holds), `label` / `ink` / `bg` are the
  // HUD chip in the status row under the HUD (app.js _syncStatusRow) — one row for
  // mechanics, copy and colour. A new status is a row here, never a timer of
  // its own.
  // Table order is priority: the first active row tints the body (app.js
  // _updatePlayerAura) and leads the status row.
  //   burning — fire on the body (owner, Oct 2026): a lit Torch's melee blow
  //             (foes), a campfire stood in or lava, foe and player alike —
  //             gains 5 s per second of exposure, up to 60 s; counts down
  //             away from fire. Each second costs floor(remaining seconds / 10),
  //             never under energyLoss: fire on the body always burns at
  //             least 1 a second (owner, Oct 2026) (burnTickLoss).
  //   poison  — a purple slime's or a snake's bite: 1 energy every 2 s for a minute; an
  //             Antidote or Elixir draws it out.
  //   pinned  — a sprung trap's jaw (app.js _tickTraps): the body holds still
  //             (_bodyHold) for the row's duration; no drain of its own (the
  //             trap's bleed is the trap's). Antidote / Elixir pry it open.
  //   petrified — the gorgon's gaze (temple_puzzles.js, the grove temple's
  //             maze trial — Medusa's roster row `gaze`): the body turns to
  //             stone, grey, for 5 s — no step, no blow, as paralysis — topped
  //             back up while the gaze holds, never stacked.
  //   blinded — a ghost's touch (its roster row's `condition`): for 15 s the
  //             player's light and sight run at `lightMul` — the reach
  //             plateau (coords.js reachRadiusM), the light ramp and a carried
  //             torch (lighting.js playerLightMul) — read live by lightMul().
  const DEFINITIONS = Object.freeze({
    // `repeat` is THE REPEAT RULE (repeatDose below — one helper for the
    // player's row and a foe's status alike): what a dose does to a body
    // already carrying the row. Absent: TOP UP (the greater of what is left
    // and the dose). burning STACKS — a HIT of fire (a torch blow, an
    // elemental's touch, a blast) banks on top, to maxDurationMs; CONTACT
    // (standing in fire: apply's `stack: false`, the scene's _ignitePlayer)
    // only lights it, and exposure grows it. poison STACKS to twice the
    // dose just given. paralysis HOLDS: nothing lands while it runs, nor
    // within `recoverMs` of it ending — the body gets its breath back.
    // frozen tops up like the rest (owner, Nov 2026: an aura refills it).
    burning: Object.freeze({ icon: 'burning', durationMs: 5000, maxDurationMs: 60000, exposureRate: 5, intervalMs: 1000, energyLoss: 1,
      repeat: Object.freeze({ mode: 'stack' }),
      label: 'Burning', tint: 0xff8c42, flicker: true, ink: '#ffb36b', bg: '#2e1a0ee8' }),
    poison: Object.freeze({ icon: 'poison', durationMs: 60000, intervalMs: 2000, energyLoss: 1,
      repeat: Object.freeze({ mode: 'stack', capMul: 2 }),
      label: 'Poison', tint: 0x9fdc8c, flicker: false, ink: '#d9b1ff', bg: '#22132ee8' }),
    venom: Object.freeze({ icon: 'venom', durationMs: 20000, intervalMs: 1000, energyLoss: 2,
      label: 'Strong poison', tint: 0x69b94b, ink: '#b6ef8b', bg: '#182a12e8' }),
    mute: Object.freeze({ icon: 'mute', durationMs: 120000, blocksSpells: true,
      label: 'Mute', tint: 0x48c9bd, ink: '#a9fff2', bg: '#10322ee8' }),
    slime_form: Object.freeze({ icon: 'slime_form', durationMs: 180000, blocksSpells: true, meleeOnly: true,
      label: 'Slime form', tint: 0x233d96, ink: '#9eb6ff', bg: '#101d42e8' }),
    confused: Object.freeze({ icon: 'confused', durationMs: 10000, maxDurationMs: 60000, steeringTakeoverMs: 20000, turnRadS: 0.3,
      label: 'Confused', tint: 0xc68ee8, flicker: false, ink: '#e8c2ff', bg: '#321b40e8' }),
    jellyfish_stun: Object.freeze({ icon: 'jellyfish_stun', durationMs: 5000, attackSpeedMul: 0.5, blocksMovement: true,
      label: 'Stunned', tint: 0x89d9ff, flicker: false, ink: '#b9eaff', bg: '#102a3ae8' }),
    frozen: Object.freeze({ icon: 'frozen', durationMs: 10000, moveSpeedMul: 0.5, attackSpeedMul: 0.5,
      label: 'Frozen', tint: FROZEN_TINT, flicker: false, ink: '#' + FROZEN_TINT.toString(16).padStart(6, '0'), bg: '#102a3ae8' }),
    paralysis: Object.freeze({ icon: 'paralysis', durationMs: 5000, maxDurationMs: 6000, blocksMovement: true, blocksAttacks: true,
      repeat: Object.freeze({ mode: 'hold', recoverMs: 3000 }),
      label: 'Paralysed', tint: 0x4f9fff, flicker: false, ink: '#b4d8ff', bg: '#0e1f3ae8' }),
    petrified: Object.freeze({ icon: 'petrified', durationMs: 5000, maxDurationMs: 5000, blocksMovement: true, blocksAttacks: true,
      label: 'Petrified', tint: 0x8f8f8f, flicker: false, ink: '#dadada', bg: '#262626e8' }),
    pinned: Object.freeze({ icon: 'pinned', durationMs: 3000, blocksMovement: true,
      label: 'Pinned', tint: 0xb8bcc8, flicker: false, ink: '#d6dae6', bg: '#1c1f28e8' }),
    blinded: Object.freeze({ icon: 'blinded', durationMs: 15000, lightMul: 0.5,
      label: 'Blinded', tint: 0x8e8ea6, flicker: false, ink: '#cfd2ea', bg: '#16162ae8' }),
  });
  function normalize(save) {
    save.fireDamageRemainder = fireRemainder(save);
    const old = save.conditions || {};
    save.conditions = {};
    for (const [id, def] of Object.entries(DEFINITIONS)) {
      const state = old[id];
      if (!state || !Number.isFinite(state.remainingMs) || state.remainingMs <= 0) continue;
      save.conditions[id] = { remainingMs: Math.min(def.maxDurationMs || def.durationMs, state.remainingMs) };
      if (def.intervalMs) save.conditions[id].nextTickMs = Number.isFinite(state.nextTickMs)
        ? Math.max(0, Math.min(def.intervalMs, state.nextTickMs)) : def.intervalMs;
    }
    return save.conditions;
  }
  function active(save, id) { return (save?.conditions?.[id]?.remainingMs || 0) > 0; }
  function confusionSteering(save) {
    return Math.max(0, Math.min(1, (save?.conditions?.confused?.remainingMs || 0) / DEFINITIONS.confused.steeringTakeoverMs));
  }
  const hasFlag = (save, flag) => Object.entries(DEFINITIONS).some(([id, def]) => def[flag] && active(save, id));
  const productOf = (save, field, invert = false) => {
    let mul = 1;
    for (const [id, def] of Object.entries(DEFINITIONS)) {
      if (def[field] && active(save, id)) mul = invert ? mul / def[field] : mul * def[field];
    }
    return mul;
  };
  function movementBlocked(save) { return hasFlag(save, 'blocksMovement'); }
  function attacksBlocked(save) { return hasFlag(save, 'blocksAttacks'); }
  function spellsBlocked(save) { return hasFlag(save, 'blocksSpells'); }
  function meleeOnly(save) { return active(save, 'slime_form'); }
  const CURSE_DEBUFFS = Object.freeze(['poison', 'blinded', 'confused', 'frozen', 'mute']);
  function curseDebuff(seed) { return CURSE_DEBUFFS[(Number(seed) >>> 0) % CURSE_DEBUFFS.length]; }
  function attackIntervalMul(save) { return productOf(save, 'attackSpeedMul', true); }
  function movementMul(save) { return movementBlocked(save) ? 0 : productOf(save, 'moveSpeedMul'); }
  // How far the player's light and sight reach, as a fraction (1: whole).
  // The product of every active row's `lightMul` — the blindness.
  function lightMul(save) { return productOf(save, 'lightMul'); }
  function fireRemainder(save) {
    const value = save.fireDamageRemainder;
    return Number.isFinite(value) && value >= 0 && value < 1 ? value : 0;
  }
  // THE STORY SHIELD (owner, Oct 2026): while a story dialog is open
  // (app.js _storyDialogOpen) the player takes no damage of any kind. Session
  // state keyed by the save object itself, never written into it, and never
  // a creature's — this is the one immunity every damage site already asks.
  const dialogShielded = new WeakSet();
  function setDialogShield(save, on) {
    if (!save || typeof save !== 'object') return;
    if (on) dialogShielded.add(save); else dialogShielded.delete(save);
  }
  function damageImmune(save, now = Date.now()) {
    return dialogShielded.has(save) || (save.immortalPotionUntil || 0) > now;
  }
  function flying(save, now = Date.now()) {
    // Natural flyers carry the same flight permanently through their kind's
    // inherited art/roster metadata, never an infinite expiry in a save.
    return (save?.flightPotionUntil || 0) > now
      || !!root.SpriteLayout?.creatureAirborne(save?.kind);
  }
  function fireImmune(save, now = Date.now()) {
    return damageImmune(save, now) || (save.fireResistancePotionUntil || 0) > now
      || !!root.Combat?.monster(save.kind)?.fireImmune;
  }
  // Energy is integral. Carry fractional fire loss between hits and saves so
  // resistance still works against small ticks; zero damage never discharges it.
  function fireDamage(save, raw, now = Date.now()) {
    if (fireImmune(save, now)) {
      save.fireDamageRemainder = 0;
      return 0;
    }
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    save.fireDamageRemainder = fireRemainder(save);
    return bankWhole(save, 'fireDamageRemainder', raw * jewelryFireDamageMul(save));
  }
  // Does the row's tint show at this instant? A `flicker` row alternates
  // every FLICKER_MS (a burn licks); a steady row always shows. One clock for
  // the player's body and every burning foe, so they flicker in step.
  const FLICKER_MS = 120;
  function conditionTintOn(id, now) {
    const def = DEFINITIONS[id];
    if (!def) return false;
    return !def.flicker || Math.floor(now / FLICKER_MS) % 2 === 0;
  }
  // ONE DOSE A SECOND (owner, Oct 2026): a status landing again within
  // APPLY_DEBOUNCE_MS of FOREGROUND PLAY since its last landing on the same
  // body is ignored — a gaze held on the body, a web walked through cell by
  // cell, a cloud stood in — so a status tops up at most once a second and a
  // per-frame source never churns the clock. The clock is the one tick()
  // advances (conditions count foreground time, never the wall), kept as
  // session state keyed by the save and never written into it; a reload
  // starts it afresh. A refused dose (immunity, a boon) leaves no stamp, and
  // a cure clears the stamp so the next bite after an Antidote lands at
  // once. The temple trial's petrify keeps the same window off this
  // constant (temple_puzzles.js).
  const APPLY_DEBOUNCE_MS = 1000;
  const doseClocks = new WeakMap();
  // `ended[id]` is when the row last ran out or was cured, on the same clock:
  // a `hold` row's recovery (repeatDose) is measured from it.
  function doseClock(save) {
    let clock = doseClocks.get(save);
    if (!clock) doseClocks.set(save, clock = { playedMs: 0, landed: {}, ended: {} });
    return clock;
  }
  // THE REPEAT RULE, in one place (owner, Nov 2026): what a dose of `doseMs`
  // does to a body with `remainingMs` of the row left (0: not carrying it),
  // by the row's `repeat` column. Returns the time the row should now hold,
  // or null when the dose is refused. Read by apply() for the player and by
  // combat.js (landStatus, poison, ignite) for a foe, so the two never drift.
  //   (none)   TOP UP: the greater of what is left and the dose — a weak hit
  //            never shortens a strong one, a hit on a fading one refills it.
  //   stack    BANK: what is left plus the dose, capped at maxDurationMs and,
  //            with `capMul`, at capMul × this dose (never below what is
  //            already left). `opts.stack === false` (contact) tops up instead.
  //   hold     REFUSE while the row runs, and for `recoverMs` after it ended
  //            (`opts.sinceEndedMs`, Infinity when it never has).
  function repeatDose(def, remainingMs, doseMs, opts = {}) {
    const r = def?.repeat || {};
    const left = Math.max(0, Number(remainingMs) || 0);
    if (r.mode === 'hold') {
      if (left > 0) return null;
      const since = opts.sinceEndedMs == null ? Infinity : opts.sinceEndedMs;
      if (since < (r.recoverMs || 0)) return null;
      return doseMs;
    }
    if (left <= 0) return doseMs;
    if (r.mode === 'stack' && opts.stack !== false) {
      let cap = def.maxDurationMs || Infinity;
      if (r.capMul > 0) cap = Math.min(cap, Math.max(left, doseMs * r.capMul));
      return Math.min(left + doseMs, cap);
    }
    return Math.max(left, doseMs);
  }
  function debounced(save, id) {
    const clock = doseClock(save), last = clock.landed[id];
    if (Number.isFinite(last) && clock.playedMs - last < APPLY_DEBOUNCE_MS) return true;
    clock.landed[id] = clock.playedMs;
    return false;
  }
  // Conditions count foreground time and keep row-specific contact semantics:
  // harmful contact resets or preserves a row as defined below. It does not
  // bank like a second consumable dose, whose wall-clock rule Buffs owns.
  function apply(save, id, now = Date.now(), options = {}) {
    const def = DEFINITIONS[id];
    if (!def) return false;
    const explicit = options.durationMs != null;
    if (explicit && (!Number.isFinite(options.durationMs) || options.durationMs <= 0)) return false;
    const duration = explicit ? Math.min(options.durationMs, def.maxDurationMs || def.durationMs) : def.durationMs;
    if (id === 'burning' && fireImmune(save, now)) return false;
    // A Toad Shrine's boon (src/shrines.js 'antidote'): poison cannot take hold.
    if ((id === 'poison' || id === 'venom') && root.Shrines && root.Shrines.leverActive(save, 'antidote')) return false;
    // The row's repeat rule (repeatDose) decides what the dose does — a held
    // row refuses and leaves no stamp; then the one-dose-a-second window.
    const clock = doseClock(save), fresh = !active(save, id);
    const ended = clock.ended[id];
    const next = repeatDose(def, fresh ? 0 : save.conditions[id].remainingMs, duration,
      { stack: options.stack, sinceEndedMs: Number.isFinite(ended) ? clock.playedMs - ended : Infinity });
    if (next == null) return false;
    if (debounced(save, id)) return false;
    save.conditions ||= {};
    // The damage-tick phase is kept across repeats.
    if (fresh) save.conditions[id] = def.intervalMs
      ? { remainingMs: next, nextTickMs: def.intervalMs } : { remainingMs: next };
    else save.conditions[id].remainingMs = next;
    return fresh;
  }
  function cure(save, id) {
    if (!active(save, id)) return false;
    const clock = doseClock(save);
    delete clock.landed[id];
    clock.ended[id] = clock.playedMs;
    delete save.conditions[id];
    return true;
  }
  // Pure periodic clock shared by player and units. Advances to each tick
  // boundary so delayed frames match steady updates.
  function advancePeriodicTick(state, elapsedMs, intervalMs, opts = {}) {
    const maxMs = opts.maxDurationMs > 0 ? opts.maxDurationMs : Infinity;
    let remainingMs = Math.max(0, Math.min(maxMs, state.remainingMs || 0));
    let elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
    if (!(intervalMs > 0)) {
      return { remainingMs: Math.max(0, remainingMs - elapsed), nextTickMs: state.nextTickMs, ticks: 0, damage: 0 };
    }
    let nextTickMs = Number.isFinite(state.nextTickMs)
      ? Math.max(0, Math.min(intervalMs, state.nextTickMs)) : intervalMs;
    const growRate = opts.growRate || 0;
    const tickLoss = opts.tickLoss;
    let ticks = 0, damage = 0;
    while (elapsed > 0 && remainingMs > 0) {
      const step = Math.min(elapsed, nextTickMs, growRate > 0 ? Infinity : remainingMs);
      remainingMs = growRate > 0 ? Math.min(maxMs, remainingMs + step * growRate)
        : Math.max(0, remainingMs - step);
      elapsed -= step;
      nextTickMs -= step;
      if (nextTickMs <= 0) {
        if (tickLoss) damage += tickLoss(remainingMs);
        ticks++;
        nextTickMs = intervalMs;
      }
    }
    return { remainingMs, nextTickMs, ticks, damage };
  }
  function advanceBurn(state, elapsedMs, exposed = false) {
    const def = DEFINITIONS.burning;
    return advancePeriodicTick(state, elapsedMs, def.intervalMs, {
      maxDurationMs: def.maxDurationMs,
      growRate: exposed ? def.exposureRate : 0,
      tickLoss: burnTickLoss,
    });
  }
  // What the next burn tick costs with this much time left (per intervalMs):
  // the charge advanceBurn levies, and what the HUD chip prints — one formula.
  function burnTickLoss(remainingMs) {
    const def = DEFINITIONS.burning;
    return def.energyLoss * Math.max(1, Math.floor(Math.max(0, remainingMs || 0) / 10000));
  }
  function tick(save, elapsedMs, options = {}) {
    if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return { ticks: 0, lost: 0, expired: false };
    doseClock(save).playedMs += elapsedMs;
    const before = save.energy ?? 0;
    let ticks = 0;
    let expired = false;
    const now = options.now ?? Date.now();
    if (fireImmune(save, now)) {
      expired = cure(save, 'burning');
      save.fireDamageRemainder = 0;
    }
    for (const [id, def] of Object.entries(DEFINITIONS)) {
      if (!active(save, id)) continue;
      const state = save.conditions[id];
      const result = id === 'burning'
        ? advanceBurn(state, elapsedMs, !!options.burningExposure)
        : advancePeriodicTick(state, elapsedMs, def.intervalMs);
      state.remainingMs = result.remainingMs;
      if (def.intervalMs) state.nextTickMs = result.nextTickMs;
      if (id === 'burning') {
        Energy.set(save, (save.energy ?? 0) - fireDamage(save, result.damage, now));
      } else if (result.ticks > 0 && !damageImmune(save, now)) {
        Energy.set(save, (save.energy ?? 0) - def.energyLoss * result.ticks);
      }
      ticks += result.ticks;
      if (state.remainingMs <= 0) {
        delete save.conditions[id];
        doseClock(save).ended[id] = doseClock(save).playedMs;
        expired = true;
      }
    }
    return { ticks, lost: before - (save.energy ?? 0), expired };
  }
  // Item effects return a refusal without mutating inventory or the food gate.
  function hasDebuffs(save) {
    return Object.keys(DEFINITIONS).some(id => active(save, id));
  }
  // Conditions are harmful; positive timed effects live in Buffs and survive.
  // Prying a trap's pin open does not remove the trap or protect against
  // fresh contact with fire or hazardous terrain.
  function clearDebuffs(save) {
    let cleared = false;
    for (const id of Object.keys(DEFINITIONS)) {
      if (cure(save, id)) cleared = true;
    }
    return cleared;
  }
  // The plain rule a status-row chip's Dragon Spirit bubble states (app.js
  // _showStatusHelp), read off the row's own numbers.
  function describe(id) {
    const d = DEFINITIONS[id];
    if (!d) return '';
    const half = (mul) => mul === 0.5 ? 'half' : `${Math.round(mul * 100)}%`;
    const rules = {
      burning: `You lose ${d.energyLoss} energy every ${shortDuration(d.intervalMs)}, and more the longer you stay in the fire. Get out of the flames.`,
      poison: `You lose ${d.energyLoss} energy every ${shortDuration(d.intervalMs)}.`,
      venom: `You lose ${d.energyLoss} energy every ${shortDuration(d.intervalMs)}.`,
      mute: 'You cannot cast spells.',
      slime_form: 'You are a dark blue slime. You can only attack in melee.',
      confused: 'Your steps wander off course.',
      jellyfish_stun: `You can't move, and you attack at ${half(d.attackSpeedMul)} speed.`,
      frozen: `You move and attack at ${half(d.moveSpeedMul)} speed.`,
      paralysis: "You can't move or attack.",
      petrified: "Turned to stone: you can't move or attack.",
      pinned: "A trap's jaws hold you in place.",
      blinded: `Your light and sight reach ${half(d.lightMul)} as far.`,
    };
    return `${rules[id] || ''} An Antidote or an Elixir cures it.`.trim();
  }
  function useAntidote(save) { return clearDebuffs(save); }
  function useElixir(save) {
    const max = Energy.maxEnergy(save);
    if (!(save.energy > 0) || (save.energy >= max && !hasDebuffs(save))) return false;
    Energy.set(save, max, max);
    clearDebuffs(save);
    return true;
  }
  root.Conditions = { DEFINITIONS, spellsBlocked, meleeOnly, CURSE_DEBUFFS, curseDebuff, FLICKER_MS, APPLY_DEBOUNCE_MS, conditionTintOn, normalize, active, confusionSteering, movementBlocked, attacksBlocked, attackIntervalMul, movementMul, lightMul, repeatDose, apply, cure, advancePeriodicTick, advanceBurn, burnTickLoss, damageImmune, setDialogShield, flying, fireImmune, fireDamage, tick, hasDebuffs, clearDebuffs, describe, useAntidote, useElixir };
})(typeof globalThis !== 'undefined' ? globalThis : this);
