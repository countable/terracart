// No shop or trader is rationed by the hour or cooldown: all doors stay open.
(function () {

const lift = (sig) => {
  const start = SCENE_SRC.indexOf('\n  ' + sig);
  const end = start < 0 ? -1 : SCENE_SRC.indexOf('\n  }\n', start);
  assert.truthy(start > 0 && end > start, `found ${sig} in app.js`);
  return SCENE_SRC.slice(start + 1, end + 4);
};
const SHOP = (0, eval)('({\n' + lift('shopInteract(sx, sy, house) {') + '\n})');

function scene({ role = null } = {}) {
  const calls = { flashes: [], house: 0, themed: 0, trader: 0, smith: 0, records: [] };
  const save = { inv: [], selSlot: -1, shopState: {} };
  const s = Object.assign(Object.create(SHOP), {
    save,
    calls,
    isStarterShop: () => false,
    isStarterBlacksmith: () => false,
    houseShopRole: () => role,
    shopCharmMul: () => 1,
    shopBucketState(h) { return ShopsMath.bucketState(save, h); },
    peekOrBuildRelicOffer: () => ({ kind: 'relic', slot: 'axe', tier: 2, price: 10 }),
    flash(t) { calls.flashes.push(t); },
    presentResidentialHouse() { calls.house++; },
    presentThemedShop(sx, sy, h, record) { calls.themed++; calls.records.push(record); },
    presentTraderOffer(sx, sy, h, record) { calls.trader++; calls.records.push(record); },
    presentBlacksmithOffer(sx, sy, offer, record) { calls.smith++; calls.records.push(record); },
  });
  return s;
}
const HOUSE = { id: 'house_1_2_3_4', kind: 'house', tier: 9 };
const withDocument = (fn) => {
  const g = globalThis.document;
  globalThis.document = { getElementById: () => null };
  try { fn(); } finally { globalThis.document = g; }
};

test('restored starter smith: keeps its pair and advances to the regular forge', () => withDocument(() => {
  const s = scene({ role: 'blacksmith' });
  const methods = ['starterSmithSlots()', 'starterBlacksmithOffer()', 'starterBlacksmithRecipe(slot)'];
  Object.assign(s, (0, eval)('({\n' + methods.map(sig => lift(sig + ' {')).join(',\n') + '\n})'));
  s.isStarterBlacksmith = h => Houses.isStarterBlacksmith(s.save, h);
  s.houseShopRole = h => Houses.houseShopRole(s.save, h);
  Houses.restoreAs(s.save, { ...HOUSE, id: 'first-home' }, 'plain');
  Houses.restoreAs(s.save, HOUSE, 'blacksmith:1');
  const offers = [];
  s.presentBlacksmithOffer = (sx, sy, offer, record, house, opts) => offers.push({ offer, opts });

  s.shopInteract(0, 0, HOUSE);
  const pair = s.save.starterSmithSlots;
  assert.eq(pair.length, 2);
  assert.eq(new Set(pair).size, 2, 'two distinct tools');
  for (const slot of pair) assert.includes(STARTER_SMITH_SLOTS, slot);
  assert.eq(offers[0].offer.slot, pair[0]);
  assert.eq(offers[0].offer.tier, 1);
  assert.eq(JSON.stringify(offers[0].opts.recipe), JSON.stringify([{ id: 'wood', qty: 5 }]));
  assert.truthy(offers[0].opts.noReroll);

  s.save = JSON.parse(JSON.stringify(s.save));
  s.shopInteract(0, 0, HOUSE);
  assert.eq(offers[1].offer.slot, pair[0], 'reload keeps the first offer');
  assert.eq(JSON.stringify(s.save.starterSmithSlots), JSON.stringify(pair));
  s.save.relics = { [pair[0]]: { tier: 1 } };
  s.shopInteract(0, 0, HOUSE);
  assert.eq(offers[2].offer.slot, pair[1], 'owning the first advances to the second');
  s.save.relics[pair[1]] = { tier: 3 };
  s.shopInteract(0, 0, HOUSE);
  assert.eq(offers[3].offer.tier, 2, 'both owned falls through to the regular forge');
  assert.eq(offers[3].opts, undefined, 'regular forge has no starter override');
}));

test('always open: a heap of deals this hour shuts no door, including traders', () => withDocument(() => {
  for (const [opts, key] of [
    [{ role: 'shop' }, 'themed'],
    [{ role: 'trader' }, 'trader'],
    [{ role: 'blacksmith' }, 'smith'],
    [{}, 'house'],
  ]) {
    const s = scene(opts);
    ShopsMath.bucketState(s.save, HOUSE).deals = 25;
    s.shopInteract(0, 0, HOUSE);
    assert.eq(s.calls[key], 1, `${key}: opens on the 26th visit of the hour`);
    assert.eq(s.calls.flashes.length, 0, `${key}: says nothing about being busy`);
  }
}));

test('always open: closed deals turn over stock and reopen immediately at shops and traders', () => withDocument(() => {
  for (const [role, key] of [['shop', 'themed'], ['trader', 'trader']]) {
    const s = scene({ role });
    s.shopInteract(0, 0, HOUSE);
    const record = s.calls.records[0];
    assert.eq(typeof record, 'function');
    record(); record();
    assert.eq(ShopsMath.bucketState(s.save, HOUSE).deals, 2);
    s.shopInteract(0, 0, HOUSE);
    assert.eq(s.calls[key], 2, `${role}: reopens immediately with no cooldown`);
    assert.eq(s.calls.flashes.length, 0);
  }
}));

test('always open: nothing in the sources asks whether a shop is ready', () => {
  for (const [name, src] of [['app.js + scene mixins', SCENE_SRC], ['render.js', RENDER_SRC],
                             ['npc.js', ALL_SRC['npc.js']], ['shops_math.js', DURATION_SOURCES['shops_math.js']]]) {
    assert.falsy(/shopReadiness|shopDealCap|dealCap|shopReadyPool|shopWaitLabel|msToNextBucket/.test(src),
      `${name}: no readiness, cap, plaque or hourly wait left`);
  }
});

})();
