// Headless tests for the shop scheduling + pricing core (src/shops_math.js).

const HOUR = ShopsMath.HOUR;

test('bucket: simple UTC hour rotation', () => {
  assert.eq(ShopsMath.bucket('h', 0), 0);
  assert.eq(ShopsMath.bucket('h', HOUR - 1), 0);
  assert.eq(ShopsMath.bucket('h', HOUR), 1);
  assert.eq(ShopsMath.bucket('other', HOUR), 1, 'shared UTC hour bucket');
});

test('no deal cap and no trader cooldown', () => {
  assert.eq(typeof ShopsMath.dealCap, 'undefined', 'no dealCap');
  assert.eq(typeof ShopsMath.readiness, 'undefined', 'no readiness');
  assert.eq(typeof ShopsMath.DEAL_COOLDOWN_MS, 'undefined', 'no trader cooldown table');
  const save = {};
  const house = { id: 'tr-1' };
  ShopsMath.recordDeal(save, house, 10000);
  for (const role of ['trader', 'shop', 'blacksmith', 'wizard', null]) {
    assert.eq(ShopsMath.dealWaitMs(save, house, role, 10000), 0, `${role}: always open`);
  }
});

test('recordDeal: increments deals and clears skips', () => {
  const save = {};
  const house = { id: 'sh-1' };
  const cur = ShopsMath.bucketState(save, house, 1000);
  cur.skips = 2;
  ShopsMath.recordDeal(save, house, 1000);
  assert.eq(cur.deals, 1);
  assert.eq(cur.skips, 0);
  assert.eq(ShopsMath.recordDeal(save, {}, 3000), null, 'house with no id banks nothing');
});

test('bucketState: resets cleanly on a new UTC hour', () => {
  const save = {};
  const house = { id: 'shopA' };
  const cur = ShopsMath.bucketState(save, house, 0);
  assert.eq(cur.deals, 0);
  assert.eq(cur.rerolls, 0);
  cur.deals = 3;
  cur.rerolls = 4;
  assert.eq(ShopsMath.bucketState(save, house, HOUR / 4).deals, 3, 'same hour keeps deals');
  assert.eq(ShopsMath.bucketState(save, house, HOUR / 4).rerolls, 4, 'same hour keeps rerolls');
  const next = ShopsMath.bucketState(save, house, HOUR);
  assert.eq(next.deals, 0, 'new hour resets deals');
  assert.eq(next.rerolls, 0, 'new hour resets rerolls');
  assert.eq(next.bucket, 1);
});

test('reroll cost: flat $5 across themed shops, smithies, and traders', () => {
  assert.eq(ShopsMath.REROLL_COST, 5);
  for (const n of [0, 1, 5, 20]) {
    assert.eq(ShopsMath.rerollCost(n), 5);
    assert.eq(ShopsMath.themedRerollCost(n), 5);
    assert.eq(ShopsMath.smithyRerollCost(n), 5);
    assert.eq(ShopsMath.traderRerollCost(n), 5);
  }
});

test('pruneShopState: removes stale-hour entries and keeps current-hour ones', () => {
  const save = { shopState: {} };
  const stale = { id: 'stale-house' };
  const fresh = { id: 'fresh-house' };
  ShopsMath.bucketState(save, stale, 0);
  ShopsMath.bucketState(save, fresh, 0);
  const later = HOUR * 3;
  ShopsMath.bucketState(save, fresh, later);
  assert.eq(ShopsMath.pruneShopState(save, later), 1);
  assert.falsy(save.shopState['stale-house']);
  assert.truthy(save.shopState['fresh-house']);
  assert.eq(ShopsMath.pruneShopState({}), 0);
});

test('rng: deterministic per (id, bucket, salt, lane); deals and rerolls pivot it', () => {
  const save = { offerSalt: 12345 };
  const house = { id: 'shopC' };
  const seq = (lane, now) => { const f = ShopsMath.rng(save, house, lane, now); return [f(), f(), f()]; };
  delete save.shopState;
  const a = seq('price', 0);
  delete save.shopState;
  const b = seq('price', 0);
  assert.eq(JSON.stringify(a), JSON.stringify(b), 'stable for same inputs');
  delete save.shopState;
  assert.truthy(JSON.stringify(a) !== JSON.stringify(seq('pool', 0)), 'lane namespaces stream');
  for (const v of a) assert.inRange(v, 0, 1, 'rng in [0,1)');
  save.shopState = { shopC: { bucket: 0, deals: 0, rerolls: 1 } };
  assert.truthy(ShopsMath.rng(save, house, 'price', 0)() !== a[0], 'reroll pivots stream');
  save.shopState = { shopC: { bucket: 0, deals: 1, rerolls: 0 } };
  assert.truthy(ShopsMath.rng(save, house, 'price', 0)() !== a[0], 'deal pivots stream');
});

test('buyPrice: within the markup band, and no relic collapses it', () => {
  const plain = { relics: {} };
  for (let s = 0; s < 50; s++) {
    const p = ShopsMath.buyPrice(plain, 100, () => Math.random());
    assert.inRange(p, Math.ceil(100 * 1.2), Math.ceil(100 * 3.0), 'within 1.2..3.0×');
  }
  const bowed = { relics: { bow: { tier: 7 } } };
  assert.eq(ShopsMath.buyPrice(bowed, 100, () => 0), 120);
  assert.eq(ShopsMath.buyPrice(bowed, 100, () => 1), 300);
});

test('listPrice: flat catalogue price including Books', () => {
  assert.eq(ShopsMath.listPrice({}, 'book'), PRICES.book);
  assert.eq(ShopsMath.listPrice({ booksBought: 10 }, 'book'), PRICES.book, 'flat Book price');
  assert.eq(ShopsMath.listPrice({}, 'torch'), PRICES.torch);
  assert.eq(ShopsMath.listPrice({}, 'chicken', 99), 99);
});

const sellGain = (base) => Math.max(1, Math.ceil(base * sellMultiplier()));

test('standPrice: undercuts par and prevents buy-then-sell arbitrage', () => {
  const save = { relics: {} };
  assert.eq(ShopsMath.standPrice(save, 40), 30);
  assert.eq(ShopsMath.standBuyMul(), 0.75);
  assert.truthy(/return clamp\(sellMul \+ STAND_ARB_MARGIN, STAND_BUY_MUL, 1\);/.test(SHOPS_MATH_SRC));
  const bases = Object.values(PRICES).filter((v) => Number.isFinite(v) && v > 0);
  assert.gt(bases.length, 50);
  for (const base of bases) {
    assert.lte(sellGain(base), ShopsMath.standPrice(save, base), `no arbitrage at $${base}`);
  }
  for (let base = 1; base <= 500; base++) {
    assert.lte(sellGain(base), ShopsMath.standPrice(save, base), `no arbitrage at $${base}`);
  }
  assert.gt(ShopsMath.buyPrice(save, 40, () => 0), ShopsMath.standPrice(save, 40));
});

function openShop(save, house, now) {
  return {
    swap: ShopsMath.rng(save, house, 'relicswap', now)() < 0.10,
    price: ShopsMath.buyPrice(save, 100, ShopsMath.rng(save, house, 'price', now)),
  };
}

test('shop offer: holds within the UTC hour, turns over at the hour boundary and on deals', () => {
  const save = { offerSalt: 7, relics: {} };
  const fort = { id: 'fort-A', kind: 'house', tier: 9 };
  const first = openShop(save, fort, 0);
  for (const t of [1, 1000, HOUR / 2, HOUR - 1]) {
    const mid = openShop(save, fort, t);
    assert.eq(mid.swap, first.swap);
    assert.eq(mid.price, first.price);
  }
  const next = openShop(save, fort, HOUR);
  assert.truthy(next.price !== first.price || next.swap !== first.swap);
  const prices = new Set();
  for (let i = 0; i < 12; i++) prices.add(openShop(save, { id: 'fort-' + i, kind: 'house', tier: 9 }, 0).price);
  assert.gt(prices.size, 1, 'different shops in the same hour make independent offers');
});

test('shop source: markup roll is seeded off the shop bucket', () => {
  const src = BUILD_SHOP_OFFER_SRC;
  assert.truthy(/shopRng\(/.test(src));
  const call = src.match(/buyPrice\(([^)]*)\)/);
  assert.truthy(call);
  assert.eq((call[1].split(',')[2] || '').trim(), 'priceRng');
});

(function () {
  const prices = { potato_seed: 1, carrot: 10, stone: 2, gem: 500 };
  const base = (over) => Object.assign({
    giveId: 'fireflower', target: 54, prices,
    isItem: () => true, capFor: () => 19,
    inv: [{ id: 'potato_seed', count: 15 }, { id: 'carrot', count: 8 }],
  }, over);
  const seeded = (seed) => { let a = seed >>> 0; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; };

  test('traderAsk: respects stack caps, prefers affordable fair stacks, never asks giveId', () => {
    let ok = 0; const N = 400;
    for (let i = 0; i < N; i++) {
      const a = ShopsMath.traderAsk(base({ rng: seeded(i * 7919 + 1) }));
      assert.truthy(a.askQty <= 19);
      assert.truthy(a.askId !== 'potato_seed');
      assert.truthy(a.askId !== 'fireflower');
      const have = a.askId === 'carrot' ? 8 : a.askId === 'potato_seed' ? 15 : 0;
      if (have >= a.askQty) ok++;
    }
    assert.truthy(ok / N >= ShopsMath.TRADER_AFFORDABLE_CHANCE - 0.05);
    const inv = [{ id: 'gem', count: 3 }, { id: 'carrot', count: 8 }, { id: 'potato_seed', count: 15 }];
    for (let i = 0; i < 200; i++) {
      const a = ShopsMath.traderAsk(base({ rng: seeded(i), inv }));
      assert.lte(a.askQty * prices[a.askId], ShopsMath.TRADER_MAX_OVERPAY * 54);
    }
    assert.eq(ShopsMath.traderAsk(base({ rng: () => 0, inv: [], prices: { gem: 500 } })).askId, 'gem');
  });
})();

test('fort mystery crate: replaces 3-reel slot machine with single-tap standard loot crate', () => {
  assert.eq(typeof ShopsMath.slotMachine, 'undefined', 'renewal-theory slot solver removed');
  assert.eq(typeof ShopsMath.slotSpin, 'undefined', '3-reel slot spin removed');
  assert.eq(ShopsMath.FORT_CRATE_COST, 25);
  assert.truthy(/presentFortCrate\(/.test(SCENE_SRC), 'fort opens mystery crate');
  const presentFortCrate = liftSceneMethod('presentFortCrate');
  const offers = [], rewards = [];
  const scene = {
    save: { money: 100, inv: [], relics: {}, armor: {} },
    moneyHTML: n => `$${n}`, iconSpanHTML: id => `[${id}]`, gearIconHTML: () => '[gear]',
    invRoomFor: () => 10,
    addToInv(id, qty) { Inventory.add(this.save, id, qty); return qty; },
    showOfferModal(o) { offers.push(o); },
    showChestRewardModal(r) { rewards.push(r); },
    flash() {}, flashLoot() {}, updateHUD() {}, _finishInventoryChange() {},
  };
  presentFortCrate.call(scene, 0, 0, { id: 'fort-1', tier: 11 });
  assert.eq(offers.length, 1);
  assert.eq(offers[0].acceptLabel, 'Open Crate');
  assert.truthy(offers[0].canAfford);
  offers[0].onAccept();
  assert.eq(rewards.length, 1, 'opens crate in a single tap');
  assert.truthy(scene.save.money !== 100 || scene.save.inv.length > 0 || Object.keys(scene.save.relics).length > 0 || Object.keys(scene.save.armor).length > 0);
});

test('rerollPeek: retries until different offer and increments rerolls once', () => {
  const cur = { bucket: 1, deals: 0, rerolls: 2 };
  const draws = ['sword', 'sword', 'shield'];
  let i = 0;
  assert.eq(ShopsMath.rerollPeek(cur, () => draws[i++], 'sword'), 'shield');
  assert.eq(cur.rerolls, 3);
  assert.eq(cur.skips, 2);
  const k = ShopsMath.offerKey;
  assert.eq(k({ kind: 'relic', slot: 'bow', tier: 3, price: 40 }), k({ kind: 'relic', slot: 'bow', tier: 3, price: 55 }));
  assert.truthy(k({ kind: 'relic', slot: 'bow', tier: 3 }) !== k({ kind: 'relic', slot: 'bow', tier: 4 }));
});

test('shop shelf: purchase replaces only its slot and Key of Commerce expands shelf to 2', () => {
  const save = { inv: [] };
  const house = { id: 'three-shelves' };
  const cur = ShopsMath.bucketState(save, house, 1000);
  let next = 0;
  const draw = () => ({ id: `stock-${next++}`, price: next * 2 });
  const first = ShopsMath.shelf(cur, draw, null, 3).slice();
  ShopsMath.recordDeal(save, house, 1001);
  ShopsMath.shelf(cur, draw, 1, 3);
  assert.eq(cur.shelf[0], first[0]);
  assert.eq(cur.shelf[2], first[2]);
  assert.truthy(cur.shelf[1].id !== first[1].id);
  assert.eq(Shops.shelfSize('seed', save), 1);
  save.inv.push({ id: 'commerce_key', count: 1 });
  assert.eq(Shops.shelfSize('seed', save), 2);
});
