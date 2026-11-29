// Run against the local game server. Append --mobile for a phone viewport and touch input.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

const base = process.argv.slice(2).find(arg => arg !== '--mobile') || 'http://localhost:8000/';
const device = process.argv.includes('--mobile')
  ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
  : { viewport: { width: 1100, height: 900 } };

async function openStation(page, id, href) {
  const url = new URL('index.html', base);
  url.search = new URLSearchParams({ sandbox: 'true', sandboxZone: id, sandboxKit: 'raw',
    skipStory: 'true', skipTutorial: 'true' });
  await page.goto(href || url.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game?.scene.getScene('map')?._sandboxLabelData?.length
    && __game.scene.getScene('map')._bootOverlayGone && !document.querySelector('#bootload'), null, { timeout: 90000 });
  await page.evaluate(() => {
    window.scene = __game.scene.getScene('map');
    scene.scene.pause();
  });
}

async function testFirstHome(page) {
  const original = { id: 'established', key: 'terracart.save.v4.established',
    data: JSON.stringify({ starterShopId: 'old-home', firstHomeId: 'old-home',
      restoredHouses: { 'old-home': 'plain' }, inv: [{ id: 'rubble', count: 17 }] }) };
  await page.goto(new URL('tools/sandbox-directory.html', base).href);
  await page.evaluate(({ id, key, data }) => {
    localStorage.setItem('terracart.saves', JSON.stringify({ active: id, slots: [
      { id, key, name: 'Established Home', createdAt: 1, lastPlayedAt: 1 },
    ] }));
    localStorage.setItem(key, data);
  }, original);
  assert(await page.locator('#reset').isChecked(), 'test directory starts with its reset switch on');
  const link = await page.locator('[data-destination="first-home"] a').getAttribute('href');
  assert.equal(new URL(link, page.url()).searchParams.get('reset'), 'false');
  await openStation(page, 'first-home', link);
  const before = await page.evaluate(() => {
    const save = scene.save;
    const player = playerWorldM(scene);
    const start = scene.cellAt(player.x, player.y);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(start.tx, start.ty));
    const wrecks = entry.objects.filter(o => o._sandboxWreck && o.id.includes('_RESTORATION_'));
    const target = wrecks.find(o => {
      const cell = scene.cellAt(o.x, o.y);
      return cell.ix === start.ix && cell.iy === start.iy + 1;
    });
    if (!target) throw Error('No repairable wreck one cell south of arrival');
    const other = wrecks.find(o => o !== target);
    const cost = Houses.wreckRestoreCost(save, target);
    const startState = { id: target.id, other: other.id, home: scene.homeWorldPos(), count: Houses.restoredCount(save),
      cost, stock: Inventory.count(save, cost.id) };
    const point = scene.worldMetersToScreen(target.x, target.y);
    interactTap(scene, point.x, point.y);
    return startState;
  });
  assert.equal(before.home, null);
  assert.equal(before.count, 0);
  assert(before.cost.qty > 0 && before.stock >= before.cost.qty);
  await page.evaluate(() => scene.scene.resume());
  await page.locator('#offer-modal').getByRole('button', { name: 'Repair house', exact: true }).click({ timeout: 5000 });
  await page.locator('#chest-reward-modal').getByRole('button', { name: 'OK', exact: true }).click({ timeout: 20000 });
  assert.deepEqual(await page.evaluate(id => [scene.save.restoredHouses[id], scene.homeWorldPos()], before.id),
    ['plain', null], 'repair leaves an ordinary house');
  async function visitHouse() {
    await page.evaluate(id => {
      const house = [...WorldGen.tileCache.values()].flatMap(e => e.objects || []).find(o => o.id === id);
      const point = scene.worldMetersToScreen(house.x, house.y);
      interactTap(scene, point.x, point.y);
    }, before.id);
  }
  const visit = page.locator('#message-modal');
  await visitHouse();
  assert.match(await visit.locator('.modal-art').evaluate(el => el.style.backgroundImage), /restore_house/);
  await visit.getByRole('button', { name: 'Later', exact: true }).click();
  assert.equal(await page.evaluate(() => scene.homeWorldPos()), null);
  await visitHouse();
  await visit.getByRole('button', { name: 'Move in', exact: true }).click();
  await page.waitForFunction(id => scene.save.firstHomeId === id, before.id, { timeout: 20000 });
  const repaired = await page.evaluate(({ other, cost }) => {
    const save = scene.save;
    const wreck = [...WorldGen.tileCache.values()].flatMap(e => e.objects || []).find(o => o.id === other);
    const options = Houses.buildOptions(save, wreck);
    flushSave();
    return { home: scene.homeWorldPos()?.id, firstHome: save.firstHomeId, count: Houses.restoredCount(save),
      stock: Inventory.count(save, cost.id), nextIsWreck: scene._isHouseWreck(wreck),
      nextHasBuildingChoices: options.length > 0 && options.every(option => !option.playerHome) };
  }, before);
  assert.deepEqual(repaired, { home: before.id, firstHome: before.id, count: 1,
    stock: before.stock - before.cost.qty, nextIsWreck: true, nextHasBuildingChoices: true });
  await openStation(page, 'first-home');
  assert.deepEqual(await page.evaluate(({ key, cost }) => ({
    home: scene.homeWorldPos(), count: Houses.restoredCount(scene.save), stock: Inventory.count(scene.save, cost.id),
    active: getActiveSaveId(), data: localStorage.getItem(key),
  }), { key: original.key, cost: before.cost }), {
    home: null, count: 0, stock: before.stock, active: original.id, data: original.data,
  });
  console.log('First Home passed: repair, illustrated visit, decline, move in, payment and saved slot preservation');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || '/usr/bin/chromium',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ ...device, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    await testFirstHome(page);
    assert.deepEqual(errors, [], 'uncaught game errors');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
