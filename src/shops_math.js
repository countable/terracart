// Shop scheduling + pricing core — simple UTC-hour rotation, seeded per-hour
// RNG, flat $5 re-rolls, buy/stand pricing, and trader barter asks.
//
// A shop's offers are derived from a deterministic RNG keyed by (house.id,
// UTC hour bucket, deals, rerolls, skips, offerSalt, lane) so the same shop
// in the same hour shows the same offer without persisting the offer object.
//
// Depends on globals from items.js (buyMarkupRange, sellMultiplier, PRICES)
// and util.js (fnv1a, fnv1aFrom, makeRng32, pickFromArray, clamp).

(function (root) {
  'use strict';

  const HOUR = 60 * 60 * 1000;
  const SHELF_SIZE = 1;
  const REROLL_COST = 5;
  const FORT_CRATE_COST = 25;

  // Simple UTC hour bucket shared across shops.
  function bucket(_houseId, now = Date.now()) {
    return Math.floor(now / HOUR);
  }

  // Live { bucket, deals, rerolls } for a house, resetting cleanly each UTC hour.
  function bucketState(save, house, now = Date.now()) {
    save.shopState = save.shopState || {};
    const id = house.id;
    const b = bucket(id, now);
    let cur = save.shopState[id];
    if (!cur || cur.bucket !== b) {
      cur = { bucket: b, deals: 0, rerolls: 0 };
      save.shopState[id] = cur;
    }
    return cur;
  }

  // Garbage-collect stale-hour entries out of save.shopState on boot.
  function pruneShopState(save, now = Date.now()) {
    if (!save || !save.shopState) return 0;
    const b = bucket(null, now);
    let n = 0;
    for (const id of Object.keys(save.shopState)) {
      const cur = save.shopState[id];
      if (!cur || cur.bucket !== b) {
        delete save.shopState[id];
        n++;
      }
    }
    return n;
  }

  // A closed deal turns over the selected shelf slot.
  function recordDeal(save, house, now = Date.now()) {
    if (!house || house.id == null) return null;
    const cur = bucketState(save, house, now);
    cur.deals += 1;
    cur.skips = 0;
    return cur;
  }

  // No shop or trader cooldown (kept as 0-returning shim for npc.js).
  function dealWaitMs() { return 0; }

  // Deterministic 0..1 RNG keyed by (house.id, UTC hour bucket, deals, rerolls,
  // skips, offerSalt, lane).
  function rng(save, house, lane = '', now = Date.now()) {
    const cur = bucketState(save, house, now);
    const seed = ((fnv1a(String(house.id)) >>> 0)
                ^ (cur.bucket >>> 0)
                ^ ((save.offerSalt || 0) >>> 0)
                ^ Math.imul(cur.rerolls + 1, 0x9e3779b1)
                ^ Math.imul(cur.deals | 0, 0x85ebca6b)
                ^ Math.imul(cur.skips | 0, 0x27d4eb2f)) >>> 0;
    return makeRng32(fnv1aFrom(seed, lane));
  }

  // Re-roll retries so a paid re-roll lands on a different offer when possible.
  const REROLL_RETRIES = 4;
  function offerKey(o) {
    if (o == null) return '';
    if (Array.isArray(o)) return o.map(offerKey).join('|');
    if (typeof o !== 'object') return String(o);
    return [o.id, o.kind, o.slot, o.tier, o.giveId, o.askId]
      .map(v => (v == null ? '' : String(v))).join('/');
  }
  function rerollPeek(cur, peek, current, tries = REROLL_RETRIES) {
    let next = peek();
    const was = offerKey(current);
    for (let i = 0; i < tries && next != null && offerKey(next) === was; i++) {
      if (cur) cur.skips = (cur.skips | 0) + 1;
      next = peek();
    }
    if (cur && next != null) cur.rerolls = (cur.rerolls | 0) + 1;
    return next;
  }

  // Shelf snapshots preserve unbought offers and prices within the current hour.
  function shelf(cur, draw, replace = null, size = SHELF_SIZE) {
    if (!Array.isArray(cur.shelf)) cur.shelf = [];
    cur.shelf.length = size;
    for (let i = 0; i < size; i++) if (cur.shelf[i] === undefined) cur.shelf[i] = null;
    for (let i = 0; i < size; i++) {
      if (replace !== null && i !== replace) continue;
      if (replace === null && cur.shelf[i]) continue;
      const previous = cur.shelf[i];
      const others = cur.shelf.filter((o, j) => j !== i && o);
      cur.shelf[i] = draw(i, others, previous) || null;
    }
    return cur.shelf;
  }

  // Cash price to BUY an item worth baseValue: random markup inside buyMarkupRange.
  function buyPrice(save, baseValue, r = Math.random) {
    const { lo, hi } = (typeof buyMarkupRange === 'function')
      ? buyMarkupRange(save.relics) : { lo: 1.2, hi: 3.0 };
    return Math.max(1, Math.ceil(baseValue * (lo + r() * (hi - lo))));
  }

  // Roadside stands undercut par while staying above resale (no arbitrage).
  const STAND_BUY_MUL = 0.75;
  const STAND_ARB_MARGIN = 0.05;
  function standBuyMul() {
    const sellMul = (typeof sellMultiplier === 'function') ? sellMultiplier() : 0.7;
    return clamp(sellMul + STAND_ARB_MARGIN, STAND_BUY_MUL, 1);
  }
  function standPrice(_save, baseValue) {
    return Math.max(1, Math.ceil(baseValue * standBuyMul()));
  }

  // Flat catalogue list price (including Books).
  function listPrice(_save, id, base) {
    return Math.max(1, base ?? ((typeof PRICES !== 'undefined' && PRICES[id]) || 1));
  }

  // Flat $5 re-roll cost across all shops, smithies, and traders.
  function rerollCost() { return REROLL_COST; }
  const themedRerollCost = rerollCost;
  const smithyRerollCost = rerollCost;
  const traderRerollCost = rerollCost;

  // Trader barter ask: prefers an affordable, fair, holdable stack in bag.
  const TRADER_AFFORDABLE_CHANCE = 0.85;
  const TRADER_MAX_OVERPAY = 3;
  function traderAsk(opts) {
    const { rng, giveId, target, inv, prices, isItem, capFor } = opts;
    const priceOf = (id) => Math.max(1, prices[id] ?? 1);
    const qtyFor = (id) => Math.max(1, Math.ceil(target / priceOf(id)));
    const priced = (id) => id && id !== giveId && (prices[id] ?? 0) > 0;
    const holdable = (id) => qtyFor(id) <= capFor(id);
    const fair = (id) => qtyFor(id) * priceOf(id) <= TRADER_MAX_OVERPAY * target;
    const held = new Map();
    for (const s of (inv || [])) {
      if (!s || !priced(s.id) || !isItem(s.id) || !((s.count ?? 0) > 0)) continue;
      held.set(s.id, (held.get(s.id) || 0) + s.count);
    }
    const owned = [...held.keys()];
    const wantAffordable = rng() < TRADER_AFFORDABLE_CHANCE;
    const firstNonEmpty = (...lists) => lists.find(l => l.length) || [];
    let ids = [];
    if (wantAffordable) ids = owned.filter(id => fair(id) && held.get(id) >= qtyFor(id));
    if (!ids.length) {
      const wishlist = Object.keys(prices).filter(k => priced(k) && isItem(k));
      const both = (id) => fair(id) && holdable(id);
      ids = firstNonEmpty(
        owned.filter(both), wishlist.filter(both),
        owned.filter(holdable), wishlist.filter(holdable),
        owned, wishlist);
    }
    if (!ids.length) return null;
    const askId = pickFromArray(ids, rng);
    return { askId, askQty: qtyFor(askId) };
  }

  root.ShopsMath = {
    HOUR, SHELF_SIZE, REROLL_COST, FORT_CRATE_COST,
    bucket, bucketState, pruneShopState, recordDeal, dealWaitMs, rng,
    REROLL_RETRIES, offerKey, rerollPeek, shelf,
    buyPrice, STAND_BUY_MUL, STAND_ARB_MARGIN, standBuyMul, standPrice, listPrice,
    rerollCost, themedRerollCost, smithyRerollCost, traderRerollCost,
    TRADER_AFFORDABLE_CHANCE, TRADER_MAX_OVERPAY, traderAsk,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
