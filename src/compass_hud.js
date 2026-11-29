// Living-silver chassis. Existing game controls keep their listeners and state;
// this layer only seats them in the relic and closes unpowered mechanisms.
const CompassHUD = {
  // These geometric inscriptions are decorative, not a translated language.
  // English module names remain in accessible labels and Spirit dialog copy.
  inscriptions: { inventory: '⋈ ⌖ ⋄ ⊓ ⌇', memories: '⌖ ⋄ ⋈ ⌇ ⊓', books: '⊓ ⌇ ⋄ ⌖ ⋈', distance: '⋄ ⊓ ⌖ ⋈ ⌇', joystick: '⌇ ⋈ ⊓ ⋄ ⌖' },
  modules: { memories: 'memories', bookchip: 'books', roadchip: 'distance',
    'inv-tabs': 'inventory', inv: 'inventory', 'move-pad': 'joystick' },
  awaken(scene, id) {
    scene._compassGlowTimers ||= new Map();
    for (const [elementId, moduleId] of Object.entries(this.modules)) {
      if (moduleId !== id) continue;
      const el = document.getElementById(elementId);
      if (!el) continue;
      clearTimeout(scene._compassGlowTimers.get(el));
      el.classList.add('compass-awakening');
      scene._compassGlowTimers.set(el, setTimeout(() => {
        el.classList.remove('compass-awakening');
        scene._compassGlowTimers.delete(el);
      }, 5000));
    }
  },
  install(scene) {
    if (typeof document === 'undefined' || scene._compassHUD) return;
    scene._compassHUD = true;
    const cleanup = [];
    scene._compassKeyboardBindings = [];
    scene._compassDecorations = [];
    document.body.classList.add('compass-hud');
    document.body.classList.toggle('compass-round', typeof HeadingUp !== 'undefined' && HeadingUp.enabled);
    const body = document.createElement('div');
    body.id = 'compass-body';
    body.setAttribute('aria-hidden', 'true');
    body.innerHTML = '<div class="compass-aperture"></div><div class="compass-header"></div><div class="compass-footer"></div><div class="compass-upper-join"></div><div class="compass-lower-join"></div><div class="compass-bearing"><img class="compass-rim-art" src="assets/ui/compass/gold-rim.svg" alt="" draggable="false"><i class="compass-bead compass-bead-ne"></i><i class="compass-bead compass-bead-se"></i><i class="compass-bead compass-bead-sw"></i><i class="compass-bead compass-bead-nw"></i><span class="compass-north"><b>N</b></span><span class="compass-east"><b>E</b></span><span class="compass-south"><b>S</b></span><span class="compass-west"><b>W</b></span></div>';
    document.body.append(body);
    // Gold uses the controls' finish, outside the silver chassis dimming/fade.
    const bearing = body.querySelector('.compass-bearing');
    bearing.setAttribute('aria-hidden', 'true');
    document.body.append(bearing);
    // One glass display, with two independent controls and power circuits.
    const knowledge = document.createElement('div');
    knowledge.id = 'compass-knowledge-display';
    knowledge.setAttribute('role', 'group');
    knowledge.setAttribute('aria-label', 'Memories and books');
    const hudRow = document.getElementById('hud-row');
    for (const id of ['memories', 'bookchip']) {
      const chip = document.getElementById(id);
      if (chip) knowledge.append(chip);
    }
    hudRow?.append(knowledge);
    const inventory = document.createElement('button');
    inventory.id = 'compass-inventory-shutter';
    inventory.type = 'button';
    inventory.textContent = 'Inventory';
    inventory.dataset.runeLabel = this.inscriptions.inventory;
    inventory.setAttribute('aria-label', 'Inventory not activated');
    inventory.addEventListener('click', () => CompassModules.tap(scene, 'inventory'));
    document.body.append(inventory);
    const energy = document.getElementById('energy');
    if (energy) {
      const needle = document.createElement('i');
      needle.className = 'compass-energy-needle';
      needle.setAttribute('aria-hidden', 'true');
      needle.innerHTML = '<svg viewBox="0 0 100 100"><defs><linearGradient id="compass-needle-gold" x2="1" y2="0"><stop stop-color="#ac751c"/><stop offset=".45" stop-color="#fff2b0"/><stop offset="1" stop-color="#dfaa32"/></linearGradient></defs><path d="M52 12L39 36H48L43 55L61 29H51Z" fill="url(#compass-needle-gold)" stroke="#78531d" stroke-width="1.4" stroke-linejoin="round"/></svg>';
      energy.prepend(needle);
      const face = document.createElement('span');
      face.className = 'compass-energy-face';
      face.setAttribute('aria-hidden', 'true');
      face.innerHTML = '<svg viewBox="0 0 100 100"><defs><pattern id="compass-dial-texture" patternUnits="userSpaceOnUse" width="100" height="100"><image href="assets/ui/compass/silver-metal.webp" width="100" height="100" preserveAspectRatio="xMidYMid slice"/></pattern><linearGradient id="compass-dial-metal" x1="0" y1="0" x2=".35" y2="1"><stop stop-color="#55544f"/><stop offset=".18" stop-color="#c6c1b7"/><stop offset=".4" stop-color="#efebe0"/><stop offset=".5" stop-color="#b1ada3"/><stop offset=".7" stop-color="#89877f"/><stop offset=".86" stop-color="#b8b4a9"/><stop offset="1" stop-color="#4d4e48"/></linearGradient></defs><circle cx="50" cy="50" r="45" fill="url(#compass-dial-texture)"/><circle cx="50" cy="50" r="45" fill="url(#compass-dial-metal)" fill-opacity=".82" stroke="#cbc5ba" stroke-opacity=".6" stroke-width="1.5"/><path d="M14.65 38.52A39 39 0 0 1 85.35 38.52" fill="none" stroke="#41423e" stroke-width="10" stroke-linecap="round"/><g fill="none" stroke-width="6" stroke-linecap="butt"><path d="M14.65 38.52A39 39 0 0 1 35.60 18.75" stroke="#d94c39"/><path d="M37.05 18.22A39 39 0 0 1 62.95 18.22" stroke="#edc34d"/><path d="M64.40 18.75A39 39 0 0 1 85.35 38.52" stroke="#77c54c"/></g></svg><span class="compass-energy-pivot"></span>';
      energy.prepend(face);
      scene._compassDecorations.push(needle, face);
      energy.tabIndex = 0;
      energy.setAttribute('role', 'button');
      const energyKeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); energy.click(); }
      };
      energy.addEventListener('keydown', energyKeydown);
      cleanup.push(() => energy.removeEventListener('keydown', energyKeydown));
    }
    // Capture before existing listeners; inventory nodes are rebuilt on pickup.
    const gate = e => {
      // Phaser's canvas extends behind the relic. Metal outside the circular
      // aperture must not turn a decorative-surface tap into a world action.
      if (e.target.tagName === 'CANVAS' && document.body.classList.contains('compass-round')) {
        const aperture = body.querySelector('.compass-aperture').getBoundingClientRect();
        const x = (e.clientX - aperture.left - aperture.width / 2) / (aperture.width / 2);
        const y = (e.clientY - aperture.top - aperture.height / 2) / (aperture.height / 2);
        if (x * x + y * y > 1) {
          e.preventDefault(); e.stopImmediatePropagation();
          return;
        }
      }
      const control = e.target.closest?.('#memories,#bookchip,#roadchip,#inv-tabs,#inv,#move-pad');
      const id = control && this.modules[control.id];
      if (!id) return;
      if (CompassModules.isActive(scene.save, id)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.type === 'click' || control.id === 'move-pad') CompassModules.tap(scene, id);
    };
    document.addEventListener('click', gate, true);
    document.addEventListener('pointerdown', gate, true);
    scene.events?.once('shutdown', () => {
      document.removeEventListener('click', gate, true);
      document.removeEventListener('pointerdown', gate, true);
      for (const [el, timer] of scene._compassGlowTimers || []) {
        clearTimeout(timer);
        el.classList.remove('compass-awakening');
      }
      delete scene._compassGlowTimers;
      for (const dispose of cleanup) dispose();
      for (const node of scene._compassDecorations) node.remove();
      for (const [el, handler] of scene._compassKeyboardBindings) {
        el.removeEventListener('keydown', handler);
        delete el._compassKeyboard;
        delete el._compassActive;
      }
      for (const elementId of Object.keys(this.modules)) document.getElementById(elementId)?.classList.remove('compass-closed');
      for (const id of new Set(Object.values(this.modules))) document.body.classList.remove(`compass-${id}-closed`);
      body.remove(); bearing.remove(); inventory.remove();
      knowledge.replaceWith(...knowledge.children);
      document.body.classList.remove('compass-hud', 'compass-round');
      scene._compassHUD = false;
      delete scene._compassEnergy;
      delete scene._compassRoad;
      delete scene._compassBearing;
      delete scene._compassKeyboardBindings;
      delete scene._compassDecorations;
    });
    this.update(scene);
  },
  // ── The coin gadget's rise ──────────────────────────────────────────────
  // Coins EARNED lift the money chip (#money): the number rolls up from the
  // old balance to the new over COIN_ROLL_MS, and the chip hops once — a rise,
  // a brighter glint, a settle (el.animate, COIN_HOP_MS). A spend paints flat
  // and at once: losing coins is not a reward. The roll is a tween that
  // updateHUD (app.js) reads every frame through coinRoll, so no timer owns
  // the number and the chip can never be left mid-count. Reduced motion
  // keeps the roll (a number changing is information) and skips the hop.
  COIN_ROLL_MS: 650,
  COIN_HOP_MS: 520,
  coinRoll(tween, now) {
    if (!tween) return null;
    const k = Math.min(1, Math.max(0, (now - tween.t0) / tween.ms));
    const eased = 1 - (1 - k) ** 3;
    return { value: Math.round(tween.from + (tween.to - tween.from) * eased), done: k >= 1 };
  },
  moneyGain(scene, from, to, now = Date.now()) {
    // A roll still running restarts from the number on screen, not the old
    // balance, so two quick pickups read as one climb.
    const live = this.coinRoll(scene._coinRoll, now);
    scene._coinRoll = { from: live && !live.done ? live.value : from, to, t0: now, ms: this.COIN_ROLL_MS };
    const el = typeof document !== 'undefined' ? document.getElementById('money') : null;
    if (!el || typeof el.animate !== 'function' || scene._reducedMotion) return;
    scene._coinHop?.cancel?.();
    scene._coinHop = el.animate([
      { transform: 'translateY(0) scale(1)', filter: 'brightness(1)' },
      { transform: 'translateY(-7px) scale(1.08)', filter: 'brightness(1.45)', offset: 0.3, easing: 'ease-in' },
      { transform: 'translateY(0) scale(1)', filter: 'brightness(1)' },
    ], { duration: this.COIN_HOP_MS, easing: 'ease-out' });
  },
  update(scene) {
    if (!scene._compassHUD) return;
    const money = document.getElementById('money');
    const moneyHidden = !scene.save.storySeen?.['coin:first'];
    if (money && money.hidden !== moneyHidden) money.hidden = moneyHidden;
    for (const id of Object.values(this.modules)) {
      const closed = !CompassModules.isActive(scene.save, id);
      document.body.classList.toggle(`compass-${id}-closed`, closed);
    }
    for (const [elementId, id] of Object.entries(this.modules)) {
      const el = document.getElementById(elementId);
      if (!el) continue;
      const active = CompassModules.isActive(scene.save, id);
      el.classList.toggle('compass-closed', !active);
      if (el._compassActive !== active) {
        el._compassActive = active;
        el.setAttribute('aria-label', CompassModules.MODULES[id] + (active ? '' : ' not activated, power low'));
      }
      if (!el.dataset.compassLabel) el.dataset.compassLabel = this.inscriptions[id];
      if (elementId !== 'inv' && elementId !== 'inv-tabs') {
        if (!el._compassKeyboard) {
          el.tabIndex = 0;
          el.setAttribute('role', 'button');
          el._compassKeyboard = true;
          const handler = e => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            if (id === 'joystick') CompassModules.tap(scene, id);
            else el.click();
          };
          el.addEventListener('keydown', handler);
          scene._compassKeyboardBindings.push([el, handler]);
        }
      }
    }
    CompassModules.drain(scene);
    // Own the #roadchip digit wheels directly from Trail (falling back to the
    // existing text when Trail is absent) so Wave P2 can drop redundant DOM
    // writes in app.js without fighting between frames.
    const distance = document.querySelector('#roadchip .road-num');
    if (distance) {
      const label = (typeof Trail !== 'undefined' && scene.save)
        ? Trail.distanceLabel(Trail.restoredMetres(scene.save.trail || { metres: 0, prizes: 0 }, scene.save.playerClass))
        : (distance.getAttribute('aria-label') || distance.textContent.trim());
      if (label && (scene._compassRoad !== label || !distance.querySelector('.compass-wheel'))) {
        scene._compassRoad = label;
        const match = label.match(/^([\d.,]+)\s*(.*)$/);
        if (match) {
          distance.setAttribute('aria-label', label);
          const digits = /^0[.,]/.test(match[1]) ? match[1].slice(1) : match[1].padStart(3, '0');
          distance.replaceChildren();
          const mkWheel = (cls, text, digit) => {
            const w = document.createElement('span');
            w.className = 'compass-wheel' + (cls ? ' ' + cls : '');
            w.textContent = text;
            if (digit) { w.dataset.previous = (Number(text) + 9) % 10; w.dataset.next = (Number(text) + 1) % 10; }
            w.setAttribute('aria-hidden', 'true');
            distance.append(w);
          };
          for (const ch of digits) mkWheel(/\d/.test(ch) ? '' : 'compass-wheel-separator', ch, /\d/.test(ch));
          mkWheel('compass-wheel-unit', match[2], false);
        }
      }
    }
    const pad = document.getElementById('move-pad');
    if (pad && !pad.querySelector('.compass-stick-directions')) {
      const directions = document.createElement('span');
      directions.className = 'compass-stick-directions';
      directions.setAttribute('aria-hidden', 'true');
      // U+FE0E asks for the TEXT glyph: phones otherwise draw ▶ and ◀ as
      // blue emoji keys.
      directions.innerHTML = '<i>▲\uFE0E</i><i>▶\uFE0E</i><i>▼\uFE0E</i><i>◀\uFE0E</i>';
      pad.append(directions);
      scene._compassDecorations.push(directions);
      const seal = document.createElement('span');
      seal.className = 'compass-stick-seal';
      seal.setAttribute('aria-hidden', 'true');
      seal.innerHTML = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="43"/><circle cx="50" cy="50" r="36"/><path class="rose-shadow" d="M50 6L57 42L79 21L58 46L94 50L58 57L79 79L54 58L50 94L43 58L21 79L42 54L6 50L42 43L21 21L46 42Z"/><path class="rose-light" d="M50 6L50 50L57 42ZM94 50L50 50L58 57ZM50 94L50 50L43 58ZM6 50L50 50L42 43Z"/><circle cx="50" cy="50" r="4"/></svg>';
      pad.append(seal);
      scene._compassDecorations.push(seal);
    }
    const energy = document.getElementById('energy');
    const value = Math.max(0, scene.save.energy || 0), max = scene.getMaxEnergy();
    const key = `${value}|${max}`;
    if (energy && scene._compassEnergy !== key) {
      scene._compassEnergy = key;
      const pct = max > 0 ? value / max : 0;
      energy.style.setProperty('--energy-angle', `${-65 + Math.min(1, pct) * 130}deg`);
      energy.setAttribute('aria-label', `Energy ${value} of ${max}`);
      energy.title = `Energy ${value} of ${max}`;
      const label = document.getElementById('energy-label');
      if (label) {
        label.style.color = pct > 0.30 ? (typeof UI_GREEN !== 'undefined' ? UI_GREEN : '#77c54c')
          : (pct > 0.10 ? (typeof UI_GOLD !== 'undefined' ? UI_GOLD : '#edc34d')
            : (typeof UI_DANGER_INK !== 'undefined' ? UI_DANGER_INK : '#d94c39'));
        label.textContent = `${value} / ${max}`;
      }
    }
    const bearing = document.querySelector('.compass-bearing');
    const angle = scene.mapRot || 0;
    if (bearing && scene._compassBearing !== angle) {
      scene._compassBearing = angle;
      bearing.style.transform = `rotate(${angle}rad)`;
      for (const letter of bearing.querySelectorAll('b')) letter.style.transform = `rotate(${-angle}rad)`;
    }
  },
};
