// What a wreck is restored AS is the player's pick (houses.js BUILD_OPTIONS,
// app.js presentWreckRestoreModal). The ladder and the ledger writer are
// pinned in houses.test.js; this file pins the scene and the turret lanes.

(function () {
test('build choice: the restore modal always restores tier-9 wrecks to a plain House', () => {
  const start = SCENE_SRC.indexOf('  presentWreckRestoreModal(sx, sy, house) {');
  assert.truthy(start > 0, 'the modal exists');
  const src = SCENE_SRC.slice(start, SCENE_SRC.indexOf('\n  }\n', start));
  assert.truthy(/const houseCard = Houses\.buildOption\('plain'\);/.test(src), 'restores as a plain House');
  assert.truthy(/const cost = Houses\.wreckRestoreCost\(this\.save\);/.test(src), 'reads plain wreck restore cost');
  assert.truthy(/const row = Houses\.restoreAs\(this\.save, house, 'plain'\);/.test(src), 'the ledger is written by restoreAs');
  assert.truthy(src.indexOf('Houses.restoreAs(') < src.indexOf('Inventory.remove('), 'a refused restore is never charged');
  assert.falsy(/shopType|preseed|PRESEED/.test(src), 'no address digit, no fixed run');
  assert.falsy(/preseedRestoreRole|PRESEED_RESTORE_ROLES/.test(SCENE_SRC), 'the fixed run is gone from the scene');
  assert.eq(Houses.PRESEED_RESTORE_ROLES, undefined);
  assert.truthy(/art: row\.art/.test(src), 'the Restored! card opens on the row\'s painting');
  assert.falsy(/fullscreen: true/.test(src), 'no longer fullscreen');
  assert.truthy(/_worldIconUrl\(texKey, frame = 0\) \{[\s\S]{0,900}?drawImage\(src, fr\.cutX, fr\.cutY, fr\.width, fr\.height/.test(SCENE_SRC), 'a world icon is cut from the frame\'s rect');
});

test('build choice: wreck restore repairs into a plain House and delays specialization to the Upgrade tab', () => {
  const start = SCENE_SRC.indexOf('  presentWreckRestoreModal(sx, sy, house) {');
  const body = SCENE_SRC.slice(start, SCENE_SRC.indexOf('\n  }\n', start) + 4).trim();
  const stock = { rubble: 100 };
  const inventory = {
    count: (save, id) => stock[id] || 0,
    ownedCount: (save, id) => stock[id] || 0,
    remove: (save, id, qty) => { stock[id] -= qty; },
  };
  const present = new Function('Houses', 'Shops', 'Inventory', 'ITEM_BY_ID', 'Render',
    'CastleStyles', 'tierBadgeHTML', 'persistSave', 'newBadgeHTML', 'UI_GREEN',
    `return ({${body}}).presentWreckRestoreModal;`)(Houses, Shops, inventory, ITEM_BY_ID,
      { houseTextureKey: () => 'house', houseTextureFrame: () => 'front' }, { get: () => ({ towerFrame: 0 }) },
      (tier) => `quality-${tier}`, () => {}, () => 'NEW', '#7c9');
  let modal;
  const scene = {
    save: { starterShopId: 'home', restoredHouses: { first: 'plain' } },
    showOfferModal: (offer) => { modal = offer; },
    iconSpanHTML: () => '[ico]', worldIconHTML: () => '', flash() {},
    _clampSelSlot() {}, _houseBlastGeometry: () => ({ x: 0, y: 0 }),
    _blastAt() {}, buildInventoryDOM() {}, questEvent() {}, _repairEnergyCost: liftSceneMethod('_repairEnergyCost'), _afterWreckGather(fn) { fn(); }, flashLoot() {},
  };
  const house = { kind: 'house', tier: 9, id: 'new' };
  present.call(scene, 0, 0, house);
  assert.eq(modal.title, 'Repair this house?');
  assert.eq(modal.acceptLabel, 'Repair house');
  assert.eq(modal.cancelLabel, 'Later');
  assert.falsy(modal.choices, 'no multi-building picker at initial wreck restore');
  assert.falsy(modal.secondary, 'no consumable magic hammer toggle');
  assert.includes(modal.blurb, 'Complete a delivery here later to upgrade', 'explains Upgrade tab branch path');
  let completeWork;
  scene._afterWreckGather = fn => { completeWork = fn; };
  modal.onAccept();
  assert.eq(scene.save.restoredHouses.new, undefined, 'wreck stays intact during work');
  assert.eq(stock.rubble, 100, 'materials are not charged during work');
  completeWork();
  assert.eq(scene.save.restoredHouses.new, 'plain', 'always restores as a plain House');
  assert.eq(stock.rubble, 100 - Houses.wreckRestoreCost({ restoredHouses: { first: 'plain' } }).qty);
});

test('build choice: the offer modal has a choice row that pays only the selected card', () => {
  const sig = /showOfferModal\(\{[^)]*choices, choice = null, pickHint = 'Tap one to see what it does' \}\)/;
  assert.truthy(sig.test(MODAL_SHELL_SRC), 'choices / choice / pickHint are parameters');
  assert.truthy(/onAccept\(hasChoices \? selected\.key : undefined\);/.test(MODAL_SHELL_SRC), 'accept hands over the key');
  assert.truthy(/if \(hasChoices && !selected\) return;/.test(MODAL_SHELL_SRC), 'nothing is paid before a pick');
  assert.truthy(/selected = choices\.length === 1 \? choices\[0\]/.test(MODAL_SHELL_SRC), 'a single card is selected on its own');
  // A card's own price lands on the cost line when it is selected, and arms accept.
  assert.truthy(/const applyChoiceCost = \(\) => \{\n\s+if \(!selected \|\| selected\.cost == null\) return;\n\s+liveCanAfford = selected\.canAfford !== false;/.test(MODAL_SHELL_SRC), 'the selected card\'s cost and affordability');
  assert.truthy(/applyChoiceCost\(\);\n\s+syncAccept\(\);/.test(MODAL_SHELL_SRC), 'applied on every pick, before accept is armed');
  assert.truthy(/\(hasChoices && choices\.some\(\(c\) => c\.cost != null\)\)/.test(MODAL_SHELL_SRC), 'a cost line exists when any card prices itself');
});

test('build choice: tapping a navigation card closes the old modal without cancelling', () => {
  const oldCreate = document.createElement;
  let removed = 0, cancelled = 0, navigated = 0, accepted = 0;
  const el = () => ({ style: {}, children: [], events: {},
    appendChild(child) { this.children.push(child); },
    addEventListener(name, fn) { this.events[name] = fn; },
    remove() { removed++; },
    click() { this.events.click({ stopPropagation() {} }); },
  });
  document.createElement = el;
  try {
    const scene = new SceneModals(), buttons = [];
    scene.makeModalShell = () => ({ wrap: el(), box: el(), mount() {},
      mkBtn(label) {
        const b = Object.assign(el(), { innerHTML: label, _setEnabled(on) { this.disabled = !on; } });
        buttons.push(b); return b;
      },
    });
    scene.showOfferModal({ choices: [{ key: 'smith', label: 'Smithy', onSelect(key) {
      assert.eq(key, 'smith');
      assert.eq(removed, 1, 'previous modal removed before opening ranks');
      navigated++;
    } }], canAfford: false, onCancel() { cancelled++; }, onAccept() { accepted++; } });
    assert.eq(navigated, 0, 'automatic selection never advances the screen');
    buttons[0].click();
    assert.eq(navigated, 1, 'tap opens ranks even without materials');
    assert.eq(cancelled, 0, 'navigation retains pending restoration');
    assert.eq(accepted, 0, 'navigation does not restore anything');
    buttons[0].click();
    assert.eq(navigated, 1, 'a closed card cannot navigate twice');
  } finally { document.createElement = oldCreate; }
});

test('build choice: the scarecrow shop is gone, and nothing pins a house by position', () => {
  for (const [name, src] of [['app.js', SCENE_SRC], ['render.js', RENDER_SRC]]) {
    assert.falsy(/scarecrowShop|ScarecrowShop/.test(src), `${name}: no forced scarecrow shop`);
  }
  assert.falsy(/findStarterBlacksmithId/.test(SCENE_SRC), 'the smithy is the first one picked, not the nearest house');
  assert.truthy(Shops.THEME_POOL.supply().includes('scarecrow'), 'the Supply Shop still sells one');
  assert.truthy(HOME_RECIPES.some((r) => r.id === 'scarecrow'), 'and Home still crafts one');
});

test('turret: a restored turret wears the castle tower and fires on the castle lane', () => {
  assert.eq(Render.houseTextureKey('turret', { id: 'h' }, {}), 'tower');
  assert.eq(BUILDING_ART.turret.def, 1, 'drawn one cell wide, the castle rim\'s own size');
  assert.eq(Render.houseTextureFrame('turret', { id: 'ruin' }, {}),
    CastleStyles.get('bastion').towerFrame, 'even a ruin identity uses the intact tower');
  assert.truthy(/origin: \[0\.5, 1\.0\],\s*dxPx: \(o\) => _houseFootPx\(o\)\.x,/.test(RENDER_SRC), 'foot-seated on its footprint like every building');
  const shadow = Render.buildingShadow({visible:true,texKey:'tower',frameVal:0,scl:1,scaleYMul:1,
    dxPx:0,dyPx:0,origin:[0.5,1],spec:{groundAtOrigin:true}},
    {getFrame:()=>({width:32,height:32})}, {x:0,y:0});
  assert.inRange(shadow.width, 32, 40, 'tower-sized art gets a matching contact shadow');
  const fire = SCENE_SRC.slice(SCENE_SRC.indexOf('  _turretFire(now, px, py, halfSpanM, enemies, pc) {'));
  const body = fire.slice(0, fire.indexOf('\n  }\n'));
  assert.truthy(/this\._forEachHouseNear\(pc, \(o\) => \{\s*if \(Houses\.displayRole\(this\.save, o\) !== 'turret'\) return;/.test(body), 'turret houses join the scan');
  assert.truthy(/list\.push\(\{ id: o\.id, x: o\.x, y: o\.y, castle: o\.id, shiny: Houses\.isShinyHouse\(this\.save, o\), tier: Houses\.buildingTier\(this\.save, o\) \}\);/.test(body), 'with their own id as the style key, shiny flag and building tier');
  assert.truthy(/if \(shopType === 'turret'\) \{/.test(SCENE_SRC), 'a tap trades nothing');
  assert.eq(Houses.displayRole({ restoredHouses: { h: 'turret' } }, { kind: 'house', tier: 9, id: 'h' }), 'turret');
});
})();

test('build choice: a shining wreck says so on both screens and on the Restored! card', () => {
  const start = SCENE_SRC.indexOf('  presentWreckRestoreModal(sx, sy, house) {');
  const body = SCENE_SRC.slice(start, SCENE_SRC.indexOf('\n  }\n', start) + 4).trim();
  const stock = { rubble: 100, wood: 100 };
  const inventory = { count: (s, id) => stock[id] || 0, ownedCount: (s, id) => stock[id] || 0, remove: (s, id, q) => { stock[id] -= q; } };
  const present = new Function('Houses', 'Shops', 'Inventory', 'ITEM_BY_ID', 'Render',
    'CastleStyles', 'tierBadgeHTML', 'persistSave', 'newBadgeHTML', 'UI_GREEN',
    `return ({${body}}).presentWreckRestoreModal;`)(Houses, Shops, inventory, ITEM_BY_ID,
      { houseTextureKey: () => 'house', houseTextureFrame: () => 'front' }, { get: () => ({ towerFrame: 0 }) },
      (tier) => `quality-${tier}`, () => {}, () => 'NEW', '#7c9');
  let modal, reward;
  const scene = {
    showOfferModal: (offer) => { modal = offer; }, showChestRewardModal: (r) => { reward = r; },
    iconSpanHTML: () => '', worldIconHTML: () => '', flash() {},
    _clampSelSlot() {}, _houseBlastGeometry: () => ({ x: 0, y: 0 }), shopLine: () => ({}),
    _blastAt() {}, buildInventoryDOM() {}, questEvent() {}, _repairEnergyCost: liftSceneMethod('_repairEnergyCost'), _afterWreckGather(fn) { fn(); }, flashLoot() {},
  };
  for (const offer of Houses.WRECK_OFFERS) {
    let house;
    for (let i = 0; !house && i < 10000; i++) {
      const o = { kind: 'house', tier: 9, id: `shine-${i}` };
      if (Houses.wreckOffer({}, o)?.key === offer.key) house = o;
    }
    scene.save = { starterShopId: 'first', restoredHouses: { first: 'plain' }, inv: [] };
    reward = null;
    present.call(scene, 0, 0, house);
    assert.includes(modal.blurb, 'This wreck shines', offer.key + ': the type screen says it shines');
    assert.includes(modal.blurb, offer.blurb, offer.key + ': and what the offer is');
    modal.onAccept('plain');
    assert.truthy(reward, offer.key + ': restored');
    assert.includes(reward.name, 'shiny', offer.key + ': the Restored! card names it shiny');
    assert.includes(reward.sub, offer.done, offer.key + ': and what the site delivered');
  }
  // An ordinary wreck stays unmarked.
  scene.save = { starterShopId: 'first', restoredHouses: { first: 'plain' }, inv: [] };
  let plain;
  for (let i = 0; !plain && i < 1000; i++) {
    const o = { kind: 'house', tier: 9, id: `plain-${i}` };
    if (!Houses.wreckOffer({}, o)) plain = o;
  }
  present.call(scene, 0, 0, plain);
  assert.falsy(modal.blurb.includes('This wreck shines'), 'an ordinary wreck has no shine line');
  modal.onAccept('plain');
  assert.falsy(reward.name.includes('shiny'), 'nor a shiny Restored! card');
});
