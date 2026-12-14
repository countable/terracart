// The scene's VENUES — the buildings you step into rather than shop at:
//   · macro stories and transactions, the inn, guildhall (and its bounty),
//     curio, scholar and training rooms;
//   · Home's sell / craft tabs, the fort's slot machine and castle wards;
//   · where Home is (homeWorldPos / inHomeRing) and the starter trailer.
//
// Moved out of app.js (bodies as the consolidation branch left them: receipts
// ride the ceremony queue, the bounty the one day ledger, Home's Craft the
// recipe counter). The methods live on `class SceneVenues`, a MIXIN:
// app.js installs them onto MapScene.prototype right after the class closes
// (installSceneMixin, from modal_shell.js), so callers still say `this.x()`.
// This file loads BEFORE app.js: the methods read app.js names and this.* at
// CALL time only.

class SceneVenues {
  // Each physical booth introduces its service once per save (_storySplashOnce).
  // True when it opened now; `onDismiss` runs when it is tapped away.
  _macroStory(kind, onDismiss, o) {
    const st = Macros.KIND_STORY[kind];
    const d = Macros.KIND_DIALOG[kind];
    if (!st || !d || o?.id == null) return false;
    return this._storySplashOnce('macro:' + kind + ':' + o.id, { art: Macros.stallArt(kind, o), title: st.title, body: st.body, onDismiss });
  }

  // Successful services share one receipt surface, after the state is committed.
  // A bounty can complete while a shop or story is open: the ceremony queue
  // keeps its receipt until that dialog ends, ahead of queued memories
  // (_drainBadgeStories drains the queue before MemoryStory).
  _macroTransaction(kind, body, onDismiss) {
    const d = Macros.KIND_DIALOG[kind], receipt = Macros.KIND_TRANSACTION[kind];
    if (!d || !receipt) return;
    this._enqueueCeremony('receipt', (done) => {
      this.showMessageModal({ kind: d.modal, kindLabel: d.label, art: receipt.art, title: receipt.title, body,
        onDismiss: () => { onDismiss?.(); done(); } });
      return true;
    });
  }

  // INN: a night's rest for coin (Macros.innRest — Rest.sleep, the Quilted
  // Cot's own routine, at the Potion of Healing's coins per energy ×
  // INN_RATE). The gate is the player's four-hour bed gate (Rest.waitMs),
  // shared with the cot, not a ledger of this inn's. A purchase, not a
  // passive rest: it is not gated on `working`, and it is not Home's
  // (HOME_R). Hard mode's empty-tank lockout refuses it like food and the fire.
  _presentInn(sx, sy, o, dress) {
    const wait = Rest.waitMs(this.save);
    if (wait > 0) { this.flash(`Rested. Back in ${shortDuration(wait)}.`, sx, sy); return; }
    if (this._zeroEnergyLocked()) { this.flash('Too far gone for a bed.', sx, sy); return; }
    const maxE = this.getMaxEnergy();
    const missing = Math.max(0, maxE - (this.save.energy ?? 0));
    if (missing <= 0) { this.flash('You\'re already rested.', sx, sy); return; }
    const price = Macros.innPrice(missing);
    this.showOfferModal({
      ...dress, kind: dress.kind,
      title: 'The innkeeper offers a bed:',
      get: 'Wake with your strength restored',
      blurb: `Sleep ${Rest.HOURS} hours through: your crops grow on while you rest. No bed will take you again for ${Rest.HOURS} hours after.`,
      cost: this.moneyHTML(price),
      canAfford: (this.save.money ?? 0) >= price,
      acceptLabel: 'Rest',
      cancelLabel: 'Later',
      onAccept: () => {
        this._presentSleep({ art: Macros.stallArt('inn', o), commit: () => {
          if (this._zeroEnergyLocked()) { this.flash('Too far gone for a bed.', sx, sy); return; }
          const moved = [];
          const r = Macros.innRest(this.save, o, this.getMaxEnergy(), Date.now(), moved);
          if (!r.ok) {
            if (r.why === 'money') this.flash(`need ${r.price}`, sx, sy);
            return;
          }
          this._finishInventoryChange();
          this._afterRest(r.gain, moved);
          persistSave(this.save);
          this._macroTransaction('inn', `You paid ${this.moneyHTML(r.price)} and restored ${r.gain} HP. You are fully rested.`);
        } });
      },
    });
  }

  // GUILDHALL: one daily kill quest per hall on the standard Quests lane.
  _presentGuildhall(sx, sy, o, dress) {
    const wait = shortDuration(msToNextUtcDay());
    if (Macros.serviceUsedToday(this.save, o.id)) {
      this.flash(Macros.waitLine('Board empty', msToNextUtcDay()), sx, sy);
      return;
    }
    const active = Macros.guildQuest(this.save, o);
    const b = active ? null : Macros.bountyFor(this.save, o);
    const target = active ? active.target : b.target;
    const pay = active ? active.reward : b.pay;
    const name = EnemyRoster.get(target)?.name || (typeof Combat !== 'undefined' ? Combat.enemyName(target) : target);
    const done = !!active && active.have >= active.need;
    this.showOfferModal({
      ...dress, kind: dress.kind,
      title: done ? 'Bounty complete!' : "Today's bounty:",
      get: `Defeat ${/^[aeiou]/i.test(name) ? 'an ' : 'a '}${name}`,
      cost: `pays ${this.moneyHTML(pay, 12)}`,
      blurb: done ? 'Return complete! Claim your guildhall bounty.'
        : active ? `In progress: ${active.have} / ${active.need}. Defeat one anywhere on the map, then return here.`
        : `Accept this hunt and defeat one anywhere on the map before the board resets in ${wait}.`,
      canAfford: !active || done,
      acceptLabel: done ? 'Claim Reward' : active ? 'In progress' : 'Accept',
      cancelLabel: 'Later',
      onAccept: () => {
        if (done) {
          const claimed = Macros.claimGuildQuest(this.save, o);
          if (!claimed) return;
          this.updateHUD?.();
          persistSave(this.save);
          this.flashLoot(`Bounty paid! +${claimed.reward}`, UI_GOLD, 1);
          this._macroTransaction('guildhall', `The hunt is complete. You received ${this.moneyHTML(claimed.reward)}.`);
          return;
        }
        if (active || Macros.serviceUsedToday(this.save, o.id)) return;
        const posted = Macros.acceptGuildQuest(this.save, o);
        if (!posted) return;
        persistSave(this.save);
        this.flash('Bounty posted!', sx, sy);
      },
    });
  }
  // No-op shims while app.js still references old bounty hooks (remove in central integration).
  _guildBountyDefeat() {}
  _tickGuildBounty() {}

  // BANK: daily vault dividend (Macros.bankCollect) — once per UTC day per bank.
  _presentBank(sx, sy, o, dress, now = Date.now()) {
    if (Macros.serviceUsedToday(this.save, o.id, now)) {
      this.flash(Macros.waitLine('Vault closed', msToNextUtcDay(now)), sx, sy);
      return;
    }
    const pay = Macros.bankDividend(this.save);
    this.showOfferModal({
      ...dress, kind: dress.kind,
      title: 'Daily vault dividend:',
      get: `Collect ${this.moneyHTML(pay)}`,
      blurb: `The bank pays ${Macros.BANK_BASE} coins plus ${Macros.BANK_PER_MEMORY} for each memory, once a day.`,
      canAfford: true,
      acceptLabel: 'Collect',
      cancelLabel: 'Later',
      onAccept: () => {
        const r = Macros.bankCollect(this.save, o);
        if (!r.ok) { this.flash(Macros.waitLine('Vault closed', r.wait), sx, sy); return; }
        persistSave(this.save);
        this._finishInventoryChange?.();
        this.flashLoot(`+${r.amount}`, UI_GOLD, 1, null, this.coinIconEl?.());
        this._macroTransaction('bank', `You collected a ${this.moneyHTML(r.amount)} vault dividend.`);
      },
    });
  }
  // No-op shim while app.js still calls _tickBankDebt() on update (remove in central integration).
  _tickBankDebt() {}

  // CURIO HALL: the ONE shared collection (Macros.CURIO_COLLECTION — things
  // that keep). Hold a listed thing the collection lacks and tap to give ONE;
  // nothing is paid. At each of Macros.CURIO_MILESTONES given, a MEMORY
  // (_bankDiscovery, `curio:<n>` — once per save; its story rides the memory
  // queue). Not a sell page and not a delivery: see src/macros.js.
  _presentCurio(sx, sy, o, dress) {
    const have = Macros.curioCount(this.save);
    const next = Macros.curioNextMilestone(have);
    const progress = next != null ? `${have} / ${next} — next memory at ${next}`
      : `${have} / ${Macros.curioCollection().length} given`;
    const sel = getSelectedSlot(this.save);
    const id = sel && (sel.count ?? 0) > 0 ? sel.id : null;
    if (!id || !Macros.curioEligible(id) || Macros.curioDonated(this.save, id)) {
      const missing = Macros.curioMissing(this.save).map((m) => itemName(m));
      const lacks = missing.length ? `It still lacks: ${missing.join(', ')}.` : 'The collection is whole.';
      const why = id && Macros.curioDonated(this.save, id) ? 'It has one of those already. '
        : id ? 'It does not collect that. ' : '';
      this.showMessageModal({
        kind: dress.kind, art: dress.art, title: `The curio hall: ${progress}`,
        body: `${why}Hold a thing it lacks and tap the hall. ${lacks}`,
      });
      return;
    }
    this.showOfferModal({
      ...dress, kind: dress.kind,
      title: `The curio hall: ${progress}`,
      get: next != null && have + 1 === next ? 'A memory returns' : 'A place in the collection',
      cost: `${this.iconSpanHTML(id)} ${itemName(id)} ×1`,
      blurb: 'Donate this to the collection. Something familiar stirs among the dusty shelves.',
      canAfford: true,
      acceptLabel: 'Donate',
      cancelLabel: 'Keep',
      onAccept: () => {
        const r = Macros.curioDonate(this.save, id);
        if (!r.ok) { this.flash(`${r.why === 'given' ? 'The hall has one already.' : 'Nothing to donate.'}`, sx, sy); return; }
        this._clampSelSlot();
        this._finishInventoryChange();
        if (r.milestone) {
          this._bankDiscovery(Macros.curioMilestoneKey(r.milestone),
            `the ${r.milestone}th curio given to the hall`);
        }
        const nx = Macros.curioNextMilestone(r.count);
        const line = nx != null ? `Donated! ${r.count} / ${nx}` : `Donated! ${r.count} given`;
        this.flashLoot(line, UI_GOLD, 1, id);
        this._macroTransaction('curio', `You donated ${itemName(id)}. The collection now holds ${r.count} curios${r.milestone ? ', and a memory has returned' : ''}.`);
      },
    });
  }

  // BOOK CLUB (SCHOLAR): standard stall shop selling tomes unlocked by reading Books.
  _presentScholar(sx, sy, o, dress) {
    const stock = Macros.scholarStock(this.save);
    if (!stock.length) {
      const read = Macros.booksRead(this.save);
      const need = Math.max(1, Macros.SCHOLAR_BOOKS_PER_PRIZE - read);
      this.showMessageModal({
        ...dress, kind: dress.kind, title: 'Book Club',
        body: `Read ${need} more ${need === 1 ? 'Book' : 'Books'} to unlock the first tome (${read} / ${Macros.SCHOLAR_BOOKS_PER_PRIZE}).`,
      });
      return;
    }
    this._presentStallOffer(sx, sy, {
      ...dress, items: stock, title: 'Unlocked tomes for sale:',
      restock: () => Macros.scholarStock(this.save),
    });
  }

  // TRAINING HALL: one DISCIPLINE per hall (Macros.trainingKindFor — melee,
  // ranged or magic damage, max energy, attack speed; Combat.TRAINING_KINDS).
  // A LEVEL for good (money AND memories recovered — Macros.buyLesson) or a
  // day-long DRILL (money only, one at a time). All of it lands in
  // Combat.trainingBonus, read by _attackFlat, trainingIntervalMul and
  // Energy.maxEnergy.
  _presentTraining(sx, sy, o, dress) {
    const kind = Macros.trainingKindFor(o);
    const row = Combat.TRAINING_KINDS[kind];
    const lp = Macros.lessonPrice(this.save, kind);
    const need = Macros.lessonMemories(this.save, kind);
    const have = this.memoriesTotal();
    const dp = Macros.drillPrice();
    const money = this.save.money ?? 0;
    const hint = row.unit === 'energy' ? 'Your breath deepens with each lesson.'
      : row.unit !== 'dmg' ? 'Your hands begin to move before you think.'
      : 'The master adjusts your stance. The next strike feels surer.';
    const refresh = () => {
      this._finishInventoryChange();
      if (row.unit === 'energy' && this.updateEnergyDOM) this.updateEnergyDOM();
    };
    this.showOfferModal({
      ...dress, kind: dress.kind,
      title: `The master teaches ${row.label.toLowerCase()}:`,
      get: lp != null ? 'A lesson that stays with you' : 'The master has taught you all they can',
      cost: lp != null ? `${this.moneyHTML(lp)} · ${need} memories required` : undefined,
      blurb: hint,
      canAfford: lp != null && money >= lp && have >= need,
      acceptLabel: 'Train',
      cancelLabel: 'Later',
      secondary: {
        label: `Drill ${this.moneyHTML(dp, 12)}`,
        disabled: money < dp,   // a drill bought mid-drill EXTENDS it (Macros.buyDrill)
        onClick: () => {
          const r = Macros.buyDrill(this.save, kind);
          if (!r.ok) { if (r.why === 'money') this.flash(`need ${r.price}`, sx, sy); return; }
          refresh();
          this.flash(`Drilled for ${shortDuration(Combat.TRAINING_BUFF_MS)}.`, sx, sy);
          this._macroTransaction('training', `You paid ${this.moneyHTML(r.price)} for a ${row.label.toLowerCase()} drill. Its bonus lasts ${shortDuration(Combat.TRAINING_BUFF_MS)}.`);
        },
      },
      onAccept: () => {
        const r = Macros.buyLesson(this.save, kind, this.memoriesTotal());
        if (!r.ok) {
          if (r.why === 'money') this.flash(`need ${r.price}`, sx, sy);
          else if (r.why === 'memories') this.flash(`need ${r.need} memories`, sx, sy);
          return;
        }
        refresh();
        this.flash(`${row.label} level ${Combat.trainingLevel(this.save, kind)}!`, sx, sy);
        this._macroTransaction('training', `You paid ${this.moneyHTML(r.price)} and reached ${row.label.toLowerCase()} level ${Combat.trainingLevel(this.save, kind)}. This lesson is permanent.`);
      },
    });
  }

  buildingFlavorTitle(house, action) {
    const st = house ? this.houseShopRole(house) : null;
    if (action === 'relic') return 'A villager offers a relic:';
    if (st === 'shop') {
      return `The ${Shops.roleLabel('shop', this.shopLine(house).theme).toLowerCase()} has fresh stock:`;
    }
    return 'A villager offers:';
  }
  // ── HOME: sell from the stash ───────────────────────────────
  // The dialog opens with a house: Home is drawn from its footprint, not a
  // sprite, so the plain house art stands in for it.
  _homeKindIcon() {
    return this.worldIconHTML('house', 30, 'front') || undefined;
  }
  // Home's luxury score rides its dialog's label chip on every page (the map
  // shows only its rank, on the sign).
  _homeKindLabel() {
    return `Luxury ${Furniture.luxuryOf(this.save, this.save.starterShopId)}`;
  }

  // SELL page: one item per tap from the selected stack — confirm first so
  // an accidental home tap can't silently dump a high-value item. Sword relic
  // scales the price from half (no sword) up to full base value at tier 7, and
  // the trailer takes a flat 25% off that (TRAILER_SELL_MUL, items.js). No shop
  // specialty bonus at home — it's a private sale, not a shopkeep's bid.
  presentHomeSell(sx, sy, targetId = null) {
    const sel = targetId == null ? this.save.inv[this.save.selSlot]
      : this.save.inv.find(stack => stack.id === targetId && stack.count > 0);
    const hasSel = sel && sel.id && Inventory.ownedCount(this.save, sel.id) > 0;
    const tabs = this._homeTabs(sx, sy, 'sell');
    const kindIcon = this._homeKindIcon();
    // Nothing sellable in hand: the page says what it is for rather than
    // flashing a stock phrase — selling is home-only, the single most
    // easily-missed rule in the economy.
    if (!hasSel) {
      this.showOfferModal({
        kind: 'shop', kindIcon, kindLabel: this._homeKindLabel(), tabs, art: 'home_sell',
        title: 'Sell from your stash',
        get: targetId ? 'Sold out' : 'Nothing picked to sell',
        blurb: 'Pick a stack in your bag, then tap Home to sell it.',
        cost: '', canAfford: false, cancelLabel: 'Leave', acceptLabel: 'Sell',
        repeat: () => this.presentHomeSell(sx, sy, targetId),
        onAccept: () => {},
      });
      return;
    }
    if (ITEM_BY_ID[sel.id]?.progressionOnly) {
      // A progression ring (the Engineer's Ring) opens no place; it does a job.
      const body = UNIQUE_JEWELRY[sel.id] ? 'Keep this ring. The roads still need it.' : 'Keep this relic. There are places only it can open.';
      this.showMessageModal({ kind: 'story', art: 'progression_portal', title: 'A journey still ahead', body });
      return;
    }
    const unitPrice = trailerSellPrice(itemValue(sel.id));
    const item = ITEM_BY_ID[sel.id];
    const sellId = sel.id;
    const iconHTML = this.iconSpanHTML(sellId);
    const itemName = item?.name || sellId;
    this.showOfferModal({
      kind: 'shop', kindIcon, kindLabel: this._homeKindLabel(), tabs, art: 'home_sell',
      title: 'Sell from your stash?',
      get: this.moneyHTML(`+${unitPrice}`),
      cost: `1× ${iconHTML} ${itemName}`,
      canAfford: true,
      acceptLabel: 'Sell',
      cancelLabel: 'Leave',
      repeat: () => this.presentHomeSell(sx, sy, sellId),
      onAccept: () => {
        const have = Inventory.ownedCount(this.save, sellId);
        if (have <= 0) { this.flash('Gone — already used.', sx, sy); return; }
        if (Inventory.remove(this.save, sellId, 1) !== 1) return;
        this._clampSelSlot();
        const gain = unitPrice;
        addMoney(this.save, gain);
        if (!this.save.storySeen?.['sale:first']) this.save.firstSalePending = true;
        this._finishInventoryChange();
        this.flashLoot(`+${gain}`, UI_GOLD, 1, sellId);
        this.questEvent('sell');
        this._firstSaleStory();
      },
    });
  }

  // Home's tab row: Sell, Upgrade (until 2nd storey), and Elevator (once parts
  // are found or any dungeon floor is unlocked).
  _homeTabs(sx, sy, active) {
    const canUpgrade = HomeArea.storeys(this.save) < 2;
    const hasElevator = typeof Elevators !== 'undefined'
      && (Elevators.unlockedFloors(this.save).length > 0 || Elevators.hasParts?.(this.save));
    if (!canUpgrade && !hasElevator) return [];
    const tabs = [{ label: 'Sell', active: active === 'sell', onSelect: () => this.presentHomeSell(sx, sy) }];
    if (canUpgrade) tabs.push({ label: 'Upgrade', active: active === 'upgrade', onSelect: () => this.presentHomeUpgrade(sx, sy) });
    if (hasElevator) tabs.push({ label: 'Elevator', active: active === 'elevator', onSelect: () => this.openElevator() });
    return tabs;
  }

  // UPGRADE page: the one-time second storey (upgradeHome).
  presentHomeUpgrade(sx, sy) {
    if (HomeArea.storeys(this.save) >= 2) { this.presentHomeSell(sx, sy); return; }
    this.showOfferModal({
      kind: 'shop', kindIcon: this._homeKindIcon(), kindLabel: this._homeKindLabel(), tabs: this._homeTabs(sx, sy, 'upgrade'), art: 'home_sell',
      title: 'Upgrade your home',
      get: 'A second storey',
      blurb: 'Raise Home to two storeys. This is permanent.',
      cost: '', canAfford: true, acceptLabel: 'Upgrade', cancelLabel: 'Leave',
      onAccept: () => {
        if (this.upgradeHome()) this.flash('Home rises a storey.', sx, sy);
      },
    });
  }

  // Restored workshops use the shared crafting transaction and discovery rules.
  presentWorkshop(sx, sy, house, targetId = null) {
    if (this.save.restoredHouses?.[house?.id] !== 'workshop') return false;
    const tier = Houses.buildingTier ? Houses.buildingTier(this.save, house) : 1;
    this._presentRecipePicker(sx, sy, {
      recipes: HOME_RECIPES.filter(r => r.station === 'workshop'), targetId,
      present: id => this.presentWorkshop(sx, sy, house, id),
      kind: 'craft', kindLabel: tier > 1 ? `Workshop ${tierBadgeHTML(tier, 11, 4)}` : 'Workshop',
      tabs: this._buildingTabs?.(sx, sy, house, 'main'),
      acceptLabel: 'Craft', costLabel: 'Ingredients',
      validate: () => this.save.restoredHouses?.[house.id] === 'workshop',
      onCraft: rec => {
        this._finishInventoryChange();
        this.flashLoot(`✨ ${itemName(rec.id)} ×1`, UI_GOLD, 1.25, rec.id);
      },
    });
    return true;
  }

  // ─── FORT QUARTERMASTER MYSTERY CRATE ────────────────────────────────────
  // Single-tap mystery crate using standard loot rolling (pickReward).
  presentFortCrate(sx, sy, _house) {
    const cost = ShopsMath.FORT_CRATE_COST;
    this.showOfferModal({
      kind: 'slots',
      kindLabel: 'Quartermaster',
      title: "Quartermaster's Mystery Crate",
      get: '1× Mystery Supply Crate',
      blurb: 'Pay coins to crack open a sealed fort crate for supplies, gear, or treasure.',
      cost: this.moneyHTML(cost),
      canAfford: (this.save.money ?? 0) >= cost,
      acceptLabel: 'Open Crate',
      cancelLabel: 'Later',
      onAccept: () => {
        if ((this.save.money ?? 0) < cost) { this.flash(`Need ${cost} coins.`, sx, sy); return; }
        addMoney(this.save, -cost);
        const reward = pickReward('chest:commerce', this.save, Math.random, { tier: 2 })
          || { kind: 'gold', amount: cost };
        let label = '', iconHTML = '', id = null;
        if (reward.kind === 'gold') {
          addMoney(this.save, reward.amount);
          label = `${reward.amount} coins`;
          iconHTML = this.moneyHTML(reward.amount, 24);
        } else if (reward.kind === 'item') {
          id = reward.id;
          const qty = reward.qty || 1;
          const fit = Math.min(qty, Math.max(0, this.invRoomFor(id)));
          if (fit > 0) this.addToInv(id, fit, false, { notWild: true, deferRefresh: true });
          const overflow = qty - fit;
          if (overflow > 0) addMoney(this.save, overflow * Math.max(1, itemValue(id)));
          label = `${qty}× ${itemName(id)}`;
          iconHTML = this.iconSpanHTML(id, 48);
        } else {
          Rewards.apply(this.save, reward, this, { notWild: true, deferRefresh: true });
          this.markRelicsDirty?.();
          label = gearName(reward.kind, reward.slot, reward.tier);
          iconHTML = this.gearIconHTML(reward.kind, reward.slot, reward.tier, 48);
        }
        this._finishInventoryChange?.();
        this.updateHUD?.();
        if (this.showChestRewardModal) {
          this.showChestRewardModal({ kind: 'slots', header: 'Mystery Crate!', iconHTML, name: label, color: UI_GOLD });
        } else {
          this.flashLoot(`Crate: ${label}`, UI_GOLD, 1.2, id);
        }
      },
    });
  }

  // WHERE HOME IS, in absolute world metres — the synthetic starter trailer's
  // own position, or the object of the real house adopted in its place (both
  // are save.starterShopId) — or null when Home isn't placed yet, or its tile
  // isn't loaded, or the player is underground.
  //   SURFACE ONLY, for the reason _nearAny refuses to let a placed ward cross
  // depths: the world is GPS-mirrored down the levels, so a Home on the
  // surface must not light, warm or ward a cave at the same (x, y).
  //   MEMOISED on the home id, because all three of Home's effects ask this
  // every frame and the adopted-house branch is a walk of every object in
  // every cached tile. Only a HIT is memoised: a miss means the house's tile
  // simply isn't loaded yet, and caching that would leave Home dark and
  // unwarded until the player adopted somewhere else.
  // The turrets of every castle the player has claimed, near the player —
  // the ward points wanderCreatures adds beside Home. SURFACE ONLY, like
  // homeWorldPos (a surface castle must not ward the cave under it). Rescanned
  // on the turret's own cadence (TURRET_SCAN_MS): claims change rarely, and
  // the objects near the player only as the player walks.
  _castleWardPoints(now, pc) {
    if ((this.depth || 0) !== 0 || !pc) return [];
    const memo = this._castleWardScan;
    if (memo && now - memo.t < TURRET_SCAN_MS && memo.tx === pc.tx && memo.ty === pc.ty) return memo.list;
    const list = [];
    this._forEachTowerNear(pc, (o) => {
      if (o.kind === 'tower' && this.isClaimedKey(o.castle)) list.push(o);
    });
    this._castleWardScan = { t: now, tx: pc.tx, ty: pc.ty, list };
    return list;
  }

  // Every turret ('tower' object) in the 3×3 tile ring about `pc`. The two
  // turret scans (_castleWardPoints, _turretFire) re-ran every TURRET_SCAN_MS
  // — the ward one on every wander tick, enemies or not — and each walked the
  // nine tiles' WHOLE object lists (tens of thousands in a town) for the
  // handful of turrets. The turrets are derived once per tile instead
  // (util.js derivedObjects), so a rebuilt or edited tile re-derives by itself.
  _forEachTowerNear(pc, fn) { this._forEachDerivedNear(pc, 'tower', fn); }
  // The houses of the 3×3 ring, off the same per-tile derived index.
  _forEachHouseNear(pc, fn) { this._forEachDerivedNear(pc, 'house', fn); }

  homeWorldPos() {
    const opts = arguments[0];
    if (!opts?.anyDepth && (this.depth || 0) !== 0) return null;
    const homeId = this.save.starterShopId;
    if (!homeId) return opts?.fallbackStart ? HomeArea.startPosition(this) : null;
    const st = this.save.starterTrailer;
    if (st && st.id === homeId) return st;   // O(1) — the common case
    const memo = this._homePosMemo;
    if (memo && memo.id === homeId) return memo.pos;
    const cache = opts?.anyDepth && WorldGen.tileCacheFor ? WorldGen.tileCacheFor(0) : WorldGen.tileCache;
    for (const e of cache.values()) {
      for (const o of (e.objects || [])) {
        if (o.id !== homeId || (!opts?.anyKind && o.kind !== 'house')) continue;
        this._homePosMemo = { id: homeId, pos: o };
        return o;
      }
    }
    return null;
  }

  // Rest is the owned Home footprint plus edge-sharing neighbours, never
  // diagonal corners. Offset absolute cells so ownership works across seams.
  isRestingAtHome(pWX, pWY) {
    if ((this.depth || 0) !== 0 || !this.save.starterShopId) return false;
    const st = this.save.starterTrailer;
    const openCabin = !!(st && !st.adopted && st.id === this.save.starterShopId);
    const cell = worldMetersToAbsCell(this, pWX, pWY);
    return [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => {
      const c = absCellOffset(this, cell.cellIX, cell.cellIY, dx, dy);
      const p = absCellCenterMeters(this, c.cellIX, c.cellIY);
      return PlacedFloor.homeCell(this, p.x, p.y) || (openCabin && sameAbsCell(this, p.x, p.y, st.x, st.y));
    });
  }
  // The broader surface ring remains shared by light, ward and story delivery.
  inHomeRing(x, y) {
    const home = this.homeWorldPos();
    if (!home) return false;
    const r = HOME_R * this.cellM;
    const dx = home.x - x, dy = home.y - y;
    return dx * dx + dy * dy <= r * r;
  }
  // May a raider (the deer) eat this crop? Its kind (Crops.raiderEats —
  // never potato). Home's yard is NOT a refuge (owner, Oct 2026): a deer may
  // walk into Home's ring and graze the beds by the door like any field —
  // a garden no deer ever visits is no garden to defend. Every crop-raid
  // test — the deer's notice, its graze, the pest pump's "is there a field
  // worth sending one at" — reads this and nothing else.
  _cropRaidable(p) {
    return raiderEatsCrop(p);
  }

  // Prefer the nearest existing house footprint, including a building whose
  // entrance is far from the player. Distance is to the polygon, not its object.
  _nearbyHomeBuilding(x, y) {
    let best = null, bestDistance = 3 * this.cellM;
    for (const [key, entry] of WorldGen.tileCache) {
      if (!entry?.buildingShapes || (entry.depth || 0) !== 0) continue;
      const [, tx, ty] = key.split('/').map(Number);
      const ox = tx * this.tileEdgeM, oy = ty * this.tileEdgeM;
      const houses = new Map((entry.objects || []).filter(o => o.kind === 'house'
        && o.id !== 'starter_trailer').map(o => [o.id, o]));
      for (const shape of entry.buildingShapes) {
        let house = houses.get(shape.key);
        const r = shape.ring;
        if (!shape.key || shape.key === 'starter_trailer' || shape.templeZone || !r || r.length < 6) continue;
        const px = x - ox, py = y - oy;
        let inside = false, distance = Infinity;
        for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
          const ax = r[j], ay = r[j + 1], bx = r[i], by = r[i + 1];
          if ((ay > py) !== (by > py) && px < ax + (py - ay) * (bx - ax) / (by - ay)) inside = !inside;
          const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
          const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
          distance = Math.min(distance, Math.hypot(px - ax - t * dx, py - ay - t * dy));
        }
        if (inside) distance = 0;
        if (!house && distance <= bestDistance) {
          // Some mapped footprints have no house object (castles and culled
          // neighbours). Keep their geometry and persist only a Home anchor.
          const owner = entry.ownerKeys?.indexOf(shape.key), n = entry.cellsPerEdge || this.cellsPerTile;
          let anchor = null, nearest = Infinity;
          if (owner > 0) for (let i = 0; i < (entry.owners?.length || 0); i++) {
            if (entry.owners[i] !== owner || !BUILDING_TYPES.has(entry.grid[i])) continue;
            const ax = ox + (i % n + 0.5) * this.cellM;
            const ay = oy + (Math.floor(i / n) + 0.5) * this.cellM;
            const d = (ax - x) ** 2 + (ay - y) ** 2;
            if (d < nearest) { nearest = d; anchor = { x: ax, y: ay }; }
          }
          if (!anchor) continue;
          house = { kind: 'house', id: shape.key, tier: shape.tier, ...anchor, _homeFootprint: true };
        }
        if (distance > bestDistance || (distance === bestDistance && best && String(house.id) >= String(best.id))) continue;
        best = house; bestDistance = distance;
      }
    }
    return best;
  }

  // Shared ground-legality predicate for Home footprints, firepits, and erased building fill.
  static _isOpenHomeTerrain(t) {
    return t != null && !WorldGen.isBuildingTerrain(t) && t !== WorldGen.T.WATER
      && t !== WorldGen.T.PIER && !WorldGen.isCobbleTerrain(t);
  }
  // Carry any surface fire standing on cell `from` to `to`.
  static _moveHomeFire(scene, from, to) {
    if (!from || !to) return;
    for (const fire of scene.save.fires || []) {
      if (PlacedFloor.onDepth(fire, 0) && sameAbsCell(scene, fire.x, fire.y, from.x, from.y)) {
        fire.x = to.x; fire.y = to.y;
      }
    }
  }

  // An open-ground 1-cell cabin may occupy any loaded open ground cell.
  _homeSiteClear(x, y) {
    const c = worldMetersToTileCell(this, x, y);
    const e = WorldGen.tileCache.get(WorldGen.tileKey(c.tx, c.ty));
    const terrain = e?.grid?.[c.iy * c.n + c.ix];
    return SceneVenues._isOpenHomeTerrain(terrain);
  }

  // Shared nonmutating site search for placement and move confirmation.
  _newHomeSite(x, y, heading = 0) {
    const at = worldMetersToAbsCell(this, x, y);
    const offset = HomeArea.placementOffsets(heading).wagon;
    for (let r = 0; r <= 3; r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const c = absCellOffset(this, at.cellIX, at.cellIY, offset.dx + dx, offset.dy + dy);
        const m = absCellCenterMeters(this, c.cellIX, c.cellIY);
        if (this._homeSiteClear(m.x, m.y)) return m;
      }
    }
    return null;
  }

  // Seat the pit on the doorstep, even when the player is standing there.
  _placeHomeFirepit(homeX, homeY, heading = this.save.homePlacementHeading || 0) {
    const home = this.save.starterTrailer;
    const { tx, ty } = worldMetersToTile(this, homeX, homeY);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    const ox = tx * this.tileEdgeM, oy = ty * this.tileEdgeM;
    const shape = entry?.buildingShapes?.find(s => s.key === home.id)
      || HomeArea.cabinShape(this.save, this.cellM, ox, oy);
    let ring, front;
    if (shape?.ring?.length >= 6) {
      ring = [];
      for (let i = 0; i < shape.ring.length; i += 2) {
        ring.push({ x: ox + shape.ring[i], y: oy + shape.ring[i + 1] });
      }
      front = RoadOverlay.streetFront(shape, tx, ty, this.tileEdgeM, this.cellM, true);
      if (!front && shape.door) front = { x: ox + shape.door.x, y: oy + shape.door.y };
    } else {
      ring = HomeArea.houseRingM(homeX, homeY, this.cellM);
    }
    front ||= HomeArea.doorPointM(homeX, homeY, this.cellM, home.door || HomeArea.doorSide(heading));
    const pit = HomeArea.doorstepCell(this, ring, front);
    if (pit) {
      SceneVenues._moveHomeFire(this, this.save.homeFirepit, pit);
      this.save.homeFirepit = pit;
      this._buildingGeomKey = null;
    }
    return pit;
  }

  // Mapped houses keep their footprint; provisioned houses sit on 1 cell when
  // the player moves in.
  _moveIntoHouse(house) {
    if (!Houses.moveIn(this.save, house)) return false;
    const { id, x, y, tier, address } = house;
    const { tx, ty } = worldMetersToTile(this, x, y);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    const adopted = !!entry?.buildingShapes?.some(shape => shape.key === id);
    this.save.starterTrailer = { id, x, y, tier, address, adopted, door: HomeArea.doorSide() };
    this._starterTrailerObj = null;
    this._placeHomeFirepit(x, y);
    this.ensureStarterTrailerObject();
    this.ensureHomeElevatorObject();
    Furniture.recompute(this);
    return true;
  }

  // Move an established Home to a nearby building or a clear 1-cell cabin site.
  _placeHome(x, y, heading = 0) {
    const existing = this._nearbyHomeBuilding(x, y);
    if (Houses.hasResident(this.save, existing)) return false;
    const wagon = existing ? null : this._newHomeSite(x, y, heading);
    if (!existing && !wagon) return false;
    this.save.homeFirepit = null;
    this.save.homePlacementHeading = heading;
    this._homePosMemo = null;
    if (existing) {
      const { id, x: hx, y: hy, tier, address } = existing;
      this.save.starterShopId = id;
      this.save.starterTrailer = { id, x: hx, y: hy, tier, address, adopted: true };
      this._starterTrailerObj = null;
      this._placeHomeFirepit(hx, hy, heading);
      this.ensureStarterTrailerObject();
    } else {
      this._makeStarterTrailer(wagon.x, wagon.y);
      this._placeHomeFirepit(wagon.x, wagon.y, heading);
      this.clearHomeFooting();
    }
    this.ensureHomeElevatorObject();
    Furniture.recompute(this);
    return true;
  }

  // No-op shim for scene_geo.js (firepit is placed immediately, no compass delay).
  _onFirstCompass() {}

  // An adjacent firepit cell must be loaded open ground (no building, water, or road).
  _firepitGroundOK(x, y) {
    const c = worldMetersToTileCell(this, x, y);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(c.tx, c.ty));
    return SceneVenues._isOpenHomeTerrain(entry?.grid?.[c.iy * c.n + c.ix]);
  }

  // Build a synthetic 1-cell cabin at (wmx, wmy), snapped to the cell centre.
  _makeStarterTrailer(wmx, wmy) {
    const { cellIX, cellIY } = worldMetersToAbsCell(this, wmx, wmy);
    const { x, y } = absCellCenterMeters(this, cellIX, cellIY);
    const id = 'starter_trailer';
    const address = ((Math.round(x) ^ Math.round(y)) >>> 0) % 1000;
    const door = HomeArea.doorSide(this.save.homePlacementHeading || 0);
    this.save.starterTrailer = { id, x, y, tier: WorldGen.T.BUILDING, address, door };
    this.save.starterShopId = id;
    this._starterTrailerObj = null;
    this.ensureStarterTrailerObject();
  }

  // Keep the synthetic 1-cell cabin present in its owning tile's object list,
  // and Home's footing clear.
  ensureStarterTrailerObject() {
    if (globalThis.FloorSandbox?.isScenario()) return;
    if ((this.depth || 0) !== 0) return;
    const pit = this.save.homeFirepit;
    if (pit && this._centeredHomeFirepit !== pit) {
      const cell = worldMetersToAbsCell(this, pit.x, pit.y);
      const centre = absCellCenterMeters(this, cell.cellIX, cell.cellIY);
      SceneVenues._moveHomeFire(this, pit, centre);
      pit.x = centre.x;
      pit.y = centre.y;
      this._centeredHomeFirepit = pit;
    }
    const st = this.save.starterTrailer;
    if (st && this.save.starterShopId === st.id) {
      if (!this._starterTrailerObj || this._starterTrailerObj.id !== st.id) {
        this._starterTrailerObj = { kind: 'house', x: st.x, y: st.y,
          tier: st.tier, id: st.id, address: st.address, _synthetic: true, _homeFootprint: !!st.adopted,
          footDx: 0, footDy: 0 };
      }
      const obj = this._starterTrailerObj;
      const { tx, ty } = worldMetersToTile(this, obj.x, obj.y);
      const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
      if (entry && entry.objects && !entry.objects.some(o => o.id === obj.id)) entry.objects.push(obj);
      // Older saves could miss the pit when the house anchor was surrounded
      // by building cells. Retry once its footprint tile has loaded.
      if (!pit && st.id === this.save.firstHomeId && entry?.grid && entry._doorstepCheckedFor !== st) {
        entry._doorstepCheckedFor = st;
        if (this._placeHomeFirepit(st.x, st.y)) persistSave(this.save);
      }
    }
    this.clearHomeFooting();
  }

  // YOUR HOUSE'S FOOTPRINT. Is the player INSIDE Home — standing on one of its cells?
  homeInside(x, y) {
    if ((this.depth || 0) !== 0 || !this.save.starterShopId) return false;
    if (x == null || y == null) {
      if (!this.playerM || !this.startWorldM) return false;
      ({ x, y } = playerWorldM(this));
    }
    const st = this.save.starterTrailer;
    return PlacedFloor.homeCell(this, x, y)
      || !!(st && !st.adopted && st.id === this.save.starterShopId && sameAbsCell(this, x, y, st.x, st.y));
  }
  upgradeHome() {
    if (!this.save.starterShopId || HomeArea.storeys(this.save) >= 2) return false;
    this.save.homeStoreys = 2;
    persistSave(this.save);
    this._buildingGeomKey = null;
    return true;
  }

  // The house round the player while they are inside it — its ring in world
  // metres and a key naming it — or null. lighting.js masks everything
  // outside that ring; the overlay takes the roof off.
  homeInterior() {
    if (!this.homeInside()) return null;
    const home = this.homeWorldPos();
    if (!home) return null;
    const { tx, ty } = worldMetersToTile(this, home.x, home.y);
    const e = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    const ox = tx * this.tileEdgeM, oy = ty * this.tileEdgeM;
    const shape = e?.buildingShapes?.find(sh => sh.key === this.save.starterShopId)
      || HomeArea.cabinShape(this.save, this.cellM, ox, oy);
    if (!shape?.ring || shape.ring.length < 6) return null;
    const ring = [];
    for (let i = 0; i < shape.ring.length; i += 2) ring.push({ x: ox + shape.ring[i], y: oy + shape.ring[i + 1] });
    return { ring, key: `${this.save.starterShopId}@${Math.round(home.x)},${Math.round(home.y)}` };
  }

  // Shared interior state for the floor renderer and lighting. Use the body,
  // not the peek camera, and keep Home's existing occupancy rules first.
  activeInterior() {
    if ((this.depth || 0) !== 0 || !this.playerM || !this.startWorldM) return null;
    const home = this.homeInterior();
    if (home) return { ...home, kind: 'home', buildingKey: this.save.starterShopId };
    const { x, y } = playerWorldM(this);
    const { tx, ty } = worldMetersToTile(this, x, y);
    const bounds = this._retailInteriorBounds || (this._retailInteriorBounds = new WeakMap());
    const castleShapes = this._castleInteriorShapes || (this._castleInteriorShapes = new WeakMap());
    const boxOf = pts => {
      const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const p of pts) {
        if (p.x < box.minX) box.minX = p.x; if (p.x > box.maxX) box.maxX = p.x;
        if (p.y < box.minY) box.minY = p.y; if (p.y > box.maxY) box.maxY = p.y;
      }
      return box;
    };
    const inspect = (entry, entryTx, entryTy) => {
      // Castle occupancy follows the real footprint, independently of claim
      // state, renderer, camera position or the availability of tower art.
      // A castle still in ruins (Houses.isCastleWreck) has no inside to open:
      // it keeps its rubble until restored.
      for (const shape of entry?.buildingShapes || []) {
        if (shape.tier !== WorldGen.T.BUILDING_LARGE || shape.templeZone || shape.cleared
          || !shape.key || !shape.ring || shape.ring.length < 6) continue;
        if (Houses.isCastleWreck(this.save, { kind: 'tower', castle: shape.key })) continue;
        const edge = entry.tileEdgeM || this.tileEdgeM;
        const ox = entryTx * edge, oy = entryTy * edge;
        if (!Number.isFinite(ox) || !Number.isFinite(oy)) continue;
        let cached = castleShapes.get(shape.ring);
        if (!cached || cached.ox !== ox || cached.oy !== oy) {
          const ring = [];
          for (let i = 0; i < shape.ring.length; i += 2) ring.push({ x: ox + shape.ring[i], y: oy + shape.ring[i + 1] });
          cached = { ox, oy, ring, box: boxOf(ring) }; castleShapes.set(shape.ring, cached);
        }
        const { ring, box } = cached;
        if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) continue;
        if (PolygonGeometry.pointInPolygon(ring, { x, y }))
          return { kind: 'castle', key: shape.key, buildingKey: shape.key, ring, holes: [] };
      }
      for (const interior of entry?.retailInteriors || []) {
        const rings = interior.rings;
        if (!rings?.[0]?.length) continue;
        let box = bounds.get(rings);
        if (!box) { box = boxOf(rings[0]); bounds.set(rings, box); }
        if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) continue;
        if (PolygonGeometry.pointInRings(rings, x, y)) {
          return { kind: 'retail', key: interior.key, buildingKey: interior.key,
            ring: rings[0], holes: rings.slice(1) };
        }
      }
      return null;
    };
    const nearby = new Set();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx + dx, ty + dy));
      if (!entry) continue;
      nearby.add(entry);
      const interior = inspect(entry, tx + dx, ty + dy);
      if (interior) return interior;
    }
    // A large footprint may be owned by a distant loaded tile. Bounds reject
    // it cheaply; inspecting fresh entries also handles tiles loaded at rest.
    for (const [tileKey, entry] of WorldGen.tileCache) {
      if (nearby.has(entry)) continue;
      const [entryTx, entryTy] = tileKey.split('/').slice(-2).map(Number);
      const interior = inspect(entry, entryTx, entryTy);
      if (interior) return interior;
    }
    return null;
  }

  // Clear incidental clutter from Home's doorstep and firepit: generated
  // objects and wild plants whose footprint touches a footing cell, and any
  // tree standing just south of the pit (HomeArea.FIREPIT_CANOPY_CELLS),
  // whose canopy would rise over the fire. Buildings, their source
  // footprints, and saved player objects always remain intact.
  clearHomeFooting() {
    if ((this.depth || 0) !== 0) return;
    const home = this.homeWorldPos();
    if (!home) return;
    const hc = worldMetersToAbsCell(this, home.x, home.y);
    const pit = this.save.homeFirepit;
    const pc = pit ? worldMetersToAbsCell(this, pit.x, pit.y) : null;
    const stamp = `${home.id}@${hc.cellIX},${hc.cellIY}` + (pc ? `/${pc.cellIX},${pc.cellIY}` : '');
    const cells = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      cells.push(absCellOffset(this, hc.cellIX, hc.cellIY, dx, dy));
    }
    if (pc) cells.push(pc);
    const key = c => c.cellIX + ',' + c.cellIY;
    const onFooting = new Set(cells.map(key));
    const canopy = new Set();
    if (pc) for (let dy = 1; dy <= HomeArea.FIREPIT_CANOPY_CELLS; dy++) canopy.add(key(absCellOffset(this, pc.cellIX, pc.cellIY, 0, dy)));
    const savedOwnerIds = SpawnOwnership.savedIds(this.save);
    const tag = stamp;
    // A starter chest on the footing moves off it with its loot
    // (Starter.reseatStarterChest); only when no cell takes it is it swept.
    const swept = (cellIX, cellIY) => onFooting.has(cellIX + ',' + cellIY);
    const sweep = (o, entry, tx, ty) => {
      if (o === this._starterTrailerObj || o.id === home.id) return false;
      if (isBuilding(o.kind) || SpawnOwnership.isProtected(o, this.save, savedOwnerIds)) return false;
      const at = o._footprintCells || o.footprintCells
        ? SpawnOwnership.footprintCells(this, o).map(key) : [key(worldMetersToAbsCell(this, o.x, o.y))];
      if (at.some(k => onFooting.has(k))) {
        return !(typeof Starter !== 'undefined' && Starter.reseatStarterChest?.(this, entry, tx, ty, o, swept));
      }
      return (isTreeLike(o.kind) || o.crop === 'palm') && at.some(k => canopy.has(k));
    };
    // Only Home's own tile and its 8 neighbours can hold a cell of a building
    // on the footing, so the rest of the cache is skipped. A tile is swept
    // again whenever either live list is replaced or changes length.
    const htx = Math.floor(home.x / this.tileEdgeM), hty = Math.floor(home.y / this.tileEdgeM);
    for (const [tileKey, entry] of WorldGen.tileCache) {
      if (!entry || !entry.objects) continue;
      const parts = tileKey.split('/');
      if (Math.abs(+parts[1] - htx) > 1 || Math.abs(+parts[2] - hty) > 1) continue;
      const seen = entry._homeFootingSeen;
      if (entry._homeFooting === tag && seen && seen.objects === entry.objects && seen.n === entry.objects.length
          && seen.plants === entry.wildplants && seen.plantN === (entry.wildplants || []).length) continue;
      for (let i = entry.objects.length - 1; i >= 0; i--) if (sweep(entry.objects[i], entry, +parts[1], +parts[2])) entry.objects.splice(i, 1);
      if (entry.wildplants) {
        for (let i = entry.wildplants.length - 1; i >= 0; i--) if (sweep(entry.wildplants[i])) entry.wildplants.splice(i, 1);
      }
      entry._homeFooting = tag;
      entry._homeFootingSeen = { objects: entry.objects, n: entry.objects.length,
        plants: entry.wildplants, plantN: (entry.wildplants || []).length };
    }
  }

  // Compatibility alias for callers expecting the Home anchor by its old name.
  _homeFootingAnchor() { return this.homeWorldPos(); }

  // ☰ menu → "Move Home here". Confirmation dialog for relocating the Home
  // trailer to the player's current position. The move costs HALF the player's
  // current coins, capped at $500 — always affordable by construction, so the
  // dialog never needs a can't-afford state; it just shows the price.
  confirmMoveHomeTrailer() {
    if (!this.save.starterShopId) {
      this.showMessageModal({ title: 'Move Home', body: 'Tap a repaired house and choose Move in to settle there first.' });
      return;
    }
    // The trailer lives on the surface (ensureStarterTrailerObject is
    // depth-0-only), so relocating from inside a cave would silently target
    // the surface spot above the player. Refuse with an explanation instead.
    if ((this.depth || 0) !== 0) {
      this.showMessageModal({ title: 'Move Home',
        body: 'Home stands on the surface. Climb back up before moving it.' });
      return;
    }
    const { x: px, y: py } = playerWorldM(this);
    const footing = this._homeFootingAt(px, py);
    if (footing?.blocked) {
      this.showMessageModal({ title: 'Move Home',
        body: footing.npcHouse
          ? 'A neighbour lives in this house. Move somewhere else before moving Home.'
          : 'There is no clear space for Home here. Move to open ground or near a house.' });
      return;
    }
    const cost = Math.min(500, Math.floor((this.save.money ?? 0) / 2));
    this.showConfirmModal({
      id: 'move-home-modal',
      kind: 'build',
      title: 'Move Home here?',
      body: footing?.house
        ? 'Make this building your Home, keeping its existing footprint.'
        : 'Build Home here.',
      acceptLabel: `Move (${this.moneyHTML(cost, 12)})`,
      onAccept: () => {
        if (!this.moveHomeTrailerHere(px, py)) {
          this.showMessageModal({ title: 'Move Home', body: 'That spot is no longer available. Your Home has stayed where it is. Move somewhere else.' });
          return;
        }
        addMoney(this.save, -cost);
        this.updateHUD();
        Save.persist(this.save);
        this.flashLoot('🏠 Home moved!');
      },
    });
  }

  // A move adopts the nearby footprint or requires a clear 2×2 site.
  _homeFootingAt(x, y) {
    const house = this._nearbyHomeBuilding(x, y);
    // Keep the nearest occupied house as a refusal, rather than silently
    // selecting another building or constructing Home beside the neighbour.
    if (Houses.hasResident(this.save, house)) {
      return { blocked: true, npcHouse: house.id };
    }
    if (house) return { house: house.id };
    return this._newHomeSite(x, y) ? null : { blocked: true };
  }

  // Relocate Home to the player's current position (_placeHome): the wagon
  // uses a nearby building or an open 2×2 site; other buildings stay intact. Works whether the current Home is a real
  // adopted house (it simply becomes a normal house again) or an existing
  // synthetic trailer (it moves). Surface-only — the confirm above guards
  // depth.
  moveHomeTrailerHere(x, y) {
    if (!this.save.starterShopId) return false;
    const p = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : playerWorldM(this);
    if (this._homeFootingAt(p.x, p.y)?.blocked) return false;
    for (const e of WorldGen.tileCache.values()) {
      if (!e.objects) continue;
      const i = e.objects.findIndex((o) => o._synthetic && (o.id === 'starter_trailer' || o._homeFootprint));
      if (i >= 0) e.objects.splice(i, 1);
    }
    if (!this._placeHome(p.x, p.y)) return false;
    return true;
  }

  isStarterBlacksmith(house) { return Houses.isStarterBlacksmith(this.save, house); }

  houseShopRole(house) { return Houses.houseShopRole(this.save, house); }

}
