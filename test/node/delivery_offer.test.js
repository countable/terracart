// Exercise the actual scene transaction with real inventory operations.
(() => {
  const lift = (name) => {
    const start = SCENE_SRC.indexOf(`\n  ${name}(`);
    return SCENE_SRC.slice(start + 1, SCENE_SRC.indexOf('\n  }\n', start) + 4);
  };
  const bonus = Number(SCENE_SRC.match(/const DELIVERY_BONUS_MULT = ([\d.]+);/)[1]);
  const methods = new Function('Inventory', 'itemValue', 'DELIVERY_BONUS_MULT', 'itemName', 'Delivery', 'addMoney',
    `return ({${lift('presentDeliveryOffer')},${lift('_settleDeal')}});`)(Inventory, itemValue, bonus, itemName, Delivery,
      (save, amount) => { save.money = (save.money || 0) + amount; });
  const offer = methods.presentDeliveryOffer;
  function scene(wanted) {
    const calls = { records: 0, quests: 0, discoveries: 0, flashes: [] };
    const s = {
      save: { inv: wanted.map(id => ({ id, count: 8 })), money: 0, deliveryCount: 2 },
      isHouseSatisfied: () => !!calls.discoveries,
      wantedProduce: () => wanted,
      iconSpanHTML: id => `<i>${id}</i>`, moneyHTML: text => text,
      showOfferModal(options) { this.offer = options; },
      flash(text) { calls.flashes.push(text); },
      _clampSelSlot() {}, questEvent() { calls.quests++; },
      _bankDiscovery() { calls.discoveries++; return true; },
      _finishInventoryChange() {}, flashLoot() {}, flashShiny() {}, _storySplashOnce() {},
      _settleDeal: methods._settleDeal,
    };
    offer.call(s, 0, 0, { id: 'house' }, () => calls.records++);
    return { s, calls };
  }
  for (const wanted of [['potato'], ['potato', 'onion', 'carrot']]) {
    test(`delivery offer: ${wanted.length} requested kinds consume exactly one order without quantity controls`, () => {
      const { s, calls } = scene(wanted);
      assert.eq(s.offer.quantity, undefined);
      for (const id of wanted) assert.truthy(s.offer.cost.includes(itemName(id)), `${id} named`);
      assert.eq((s.offer.cost.match(/×1/g) || []).length, wanted.length, 'each requested amount shown');
      s.offer.onAccept(99); // Old callers cannot multiply a household's order.
      for (const id of wanted) assert.eq(Inventory.count(s.save, id), 7);
      assert.eq(s.save.money, Math.max(1, Math.round(wanted.reduce((n, id) => n + Math.max(1, itemValue(id)), 0) * bonus)));
      assert.eq(s.save.deliveryCount, 3);
      assert.eq(calls.records, 1);
      assert.eq(calls.quests, 1);
      assert.eq(calls.discoveries, 1);
      const money = s.save.money;
      s.offer.onAccept();
      assert.eq(s.save.money, money, 'a repeated accept cannot pay again');
      for (const id of wanted) assert.eq(Inventory.count(s.save, id), 7);
    });
  }
  test('delivery offer: losing one requested item while the offer is open removes nothing and pays nothing', () => {
    const { s, calls } = scene(['potato', 'onion']);
    Inventory.remove(s.save, 'onion', 8);
    s.offer.onAccept();
    assert.eq(Inventory.count(s.save, 'potato'), 8);
    assert.eq(s.save.money, 0);
    assert.eq(s.save.deliveryCount, 2);
    assert.eq(calls.records, 0);
    assert.eq(calls.discoveries, 0);
    assert.eq(calls.quests, 0);
    assert.truthy(calls.flashes.length);
  });
  test('delivery offer: moving into the requesting house cancels its unpaid offer', () => {
    const { s, calls } = scene(['potato']);
    s.save.starterShopId = 'house';
    s.offer.onAccept();
    assert.eq(Inventory.count(s.save, 'potato'), 8);
    assert.eq(s.save.money, 0);
    assert.eq(calls.discoveries, 0);
  });

  test('Delivery Fort: the first fort takes unserved household orders after reload; the remote list only tracks the fort', () => {
    const first = { id: 'west', kind: 'house', tier: 11, x: 30, y: 42 };
    const other = { ...first, id: 'east' };
    const save = JSON.parse(JSON.stringify({ unlockedForts: { west: true, east: true },
      restoredHouses: { home: 'plain', paid: 'plain', smith: 'blacksmith', waiting: 'plain' },
      discovered: { 'house:paid': true }, houseWishlists: { waiting: ['potato'] },
      starterShopId: 'home', inv: [{ id: 'potato', count: 1 }] }));
    let rows, buttons, offered;
    const element = () => ({ style: {}, appendChild(row) { rows.push(row); },
      addEventListener(name, fn) { this[name] = () => fn({ stopPropagation() {} }); }, remove() {} });
    const document = { createElement: element, getElementById: () => null };
    const s = { save, isStarterShop: () => false, worldMetersToScreen: () => ({ x: 8, y: 9 }),
      presentFortCrate(x, y, h) { this.crate = h.id; }, flashAtPlayer() {}, iconSpanHTML: id => id, moneyHTML: x => x,
      makeModalShell() {
        rows = []; buttons = [];
        return { box: element(), wrap: element(), mount() {}, mkBtn(html) {
          const button = { ...element(), innerHTML: html }; buttons.push(button); return button;
        } };
      },
      presentDeliveryOffer(x, y, h) { offered = h; },
    };
    for (const name of ['shopInteract', 'knownDeliveryHouses', '_deliveryFortLocation', 'openDeliveryMenu', 'wantedProduce', 'isHouseSatisfied']) {
      s[name] = liftSceneMethod(name, { document, deliverySetPrice: () => 6, persistSave() {} });
    }
    s.shopInteract(0, 0, other); assert.eq(s.crate, other.id, 'later fort opens the mystery crate');
    s.shopInteract(0, 0, first);
    assert.eq(save.deliveryFort.x, 30, 'visiting the legacy fort remembers its location');
    assert.eq(s.knownDeliveryHouses().map(h => h.id).join(','), 'waiting', 'out-of-tile order excludes Home, shops and paid households');
    const order = buttons.find(b => b.innerHTML.includes('Deliver ›'));
    assert.truthy(order.innerHTML.includes('House 4'));
    order.click();
    assert.eq(offered.id, 'waiting');
    s.openDeliveryMenu();
    assert.falsy(buttons.some(b => b.innerHTML.includes('Deliver ›')));
    const track = buttons.find(b => b.innerHTML === 'Track the Delivery Fort');
    track.click();
    assert.eq(s.deliveryCompass.id, first.id);
    assert.eq(s.deliveryCompass.y, 42);
  });
})();
