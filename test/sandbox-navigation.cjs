// Run against the local game server. Use --mobile for the compact phone layout.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

const mobile = process.argv.includes('--mobile');
const base = process.argv.slice(2).find(arg => arg !== '--mobile') || 'http://localhost:8000/';

async function ready(page) {
  await page.waitForFunction(() => window.__scene?._sandboxMode && __scene._bootOverlayGone
    && !document.querySelector('#bootload'), null, { timeout: 90000 });
}

async function openLab(page) {
  await page.locator('#menu > summary').click();
  const lab = page.locator('#menu-modal #sandbox-controls');
  await lab.waitFor();
  if (!await lab.evaluate(el => el.open)) await lab.locator('summary').click();
  return lab;
}

async function testDestinations(page) {
  const url = new URL('index.html', base);
  url.search = new URLSearchParams({ sandbox: 'true', sandboxZone: 'cave-rock', reset: 'true',
    skipStory: 'true', skipTutorial: 'true', autoTorch: 'true' });
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await ready(page);
  const depth = page.locator('#depth-tag');
  const floor = await page.evaluate(() => __scene.depth);
  assert(floor > 0);
  assert.equal(await depth.innerText(), 'Depth ' + floor);
  const tag = await depth.boundingBox();
  const menu = await page.locator('#menu > summary').boundingBox();
  assert(tag && tag.y >= menu.y + menu.height, 'underground depth is visible below the menu');

  await openLab(page);
  assert.equal(await depth.isVisible(), false);
  const menuPanel = page.locator('#menu-modal');
  if (mobile) {
    await page.setViewportSize({ width: 320, height: 480 });
    await page.waitForFunction(() => {
      const copy = document.querySelector('#menu-modal .modal-copy');
      return copy.scrollHeight > copy.clientHeight;
    });
  }
  const close = menuPanel.getByRole('button', { name: 'Close', exact: true });
  await close.click();
  await menuPanel.waitFor({ state: 'detached' });
  if (mobile) await page.setViewportSize({ width: 320, height: 568 });
  assert(await depth.isVisible());
  await openLab(page);
  await page.keyboard.press('Escape');
  await menuPanel.waitFor({ state: 'detached' });
  assert(await page.locator('#menu > summary').evaluate(el => el === document.activeElement));
  const lab = await openLab(page);
  await lab.getByLabel('Sandbox destination').selectOption('first-home');
  await lab.getByLabel('Sandbox equipment').selectOption('raw');
  await lab.getByRole('button', { name: 'Load destination / reload fixtures' }).click();
  await page.waitForURL('**/*sandboxZone=first-home*');
  await ready(page);
  const params = new URL(page.url()).searchParams;
  assert.equal(params.get('sandboxKit'), 'raw');
  for (const flag of ['skipStory', 'skipTutorial', 'autoTorch']) assert.equal(params.get(flag), 'true');
  assert.equal(params.has('reset'), false);
  assert.equal(await page.evaluate(() => __scene.depth), 0);
  assert.equal(await depth.isVisible(), false);
}

async function testHomeKeyboard(page) {
  // Aim a real pointer at the authored wreck one cell south of arrival.
  const at = await page.evaluate(() => {
    const s = __scene, p = playerWorldM(s), start = s.cellAt(p.x, p.y);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(start.tx, start.ty));
    const wreck = entry.objects.find(o => {
      if (!o._sandboxWreck) return false;
      const c = s.cellAt(o.x, o.y);
      return c.ix === start.ix && c.iy === start.iy + 1;
    });
    const t = s.worldMetersToScreen(wreck.x, wreck.y);
    const r = s.game.canvas.getBoundingClientRect();
    return { x: r.x + (s.viewCenterX + (t.x - s.viewCenterX) * s.mapZoom) * r.width / W,
      y: r.y + (s.viewCenterY + (t.y - s.viewCenterY) * s.mapZoom) * r.height / H };
  });
  if (mobile) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  const offer = page.locator('#offer-modal');
  await offer.waitFor();
  assert.equal(await offer.getAttribute('role'), 'dialog');
  assert.equal(await offer.getAttribute('aria-modal'), 'true');
  assert(await offer.evaluate(el => el.contains(document.activeElement)));
  const repair = offer.locator('button.compass-action-primary');
  assert.equal(await repair.count(), 1, 'Home repair has one primary action');
  const before = await page.evaluate(() => Houses.restoredCount(__scene.save));
  for (const key of ['Tab', 'Shift+Tab']) {
    let reachedRepair = false;
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(key);
      assert(await offer.evaluate(el => el.contains(document.activeElement)), key + ' escaped the offer');
      if (await repair.evaluate(el => el === document.activeElement)) reachedRepair = true;
    }
    assert(reachedRepair, key + ' reaches the repair button');
  }
  await page.evaluate(() => __scene.showMessageModal({ kind: 'note', title: 'Repair details',
    body: 'Read the repair details.', keepOffer: true, mustAcknowledge: true }));
  const details = page.locator('#message-modal');
  await page.keyboard.press('Escape');
  assert(await details.isVisible(), 'required acknowledgement waits for its button');
  await page.keyboard.press('Shift+Tab');
  assert(await details.evaluate(el => el.contains(document.activeElement)));
  await page.keyboard.press('Enter');
  await details.waitFor({ state: 'detached' });
  assert(await offer.evaluate(el => el.contains(document.activeElement)), 'return focus to the offer');
  for (let i = 0; i < 8 && !await repair.evaluate(el => el === document.activeElement); i++) {
    await page.keyboard.press('Tab');
  }
  assert(await repair.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  await page.waitForFunction(count => Houses.restoredCount(__scene.save) === count + 1, before);
}

async function testFloorControls(page) {
  const viewer = new URL('tools/floor-viewer.html?seed=1', base);
  await page.goto(viewer.href);
  await page.locator('#playSandbox').click({ timeout: 90000 });
  await ready(page);
  let lab = await openLab(page);
  await Promise.all([page.waitForNavigation(), lab.getByRole('button', { name: 'Restart this map' }).click()]);
  await ready(page);
  lab = await openLab(page);
  await lab.getByRole('link', { name: 'Return to floor viewer' }).click();
  await page.waitForURL('**/tools/floor-viewer.html*');
  assert.equal(new URL(page.url()).searchParams.get('seed'), '1');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || '/usr/bin/chromium',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', isMobile: mobile, hasTouch: mobile,
      viewport: mobile ? { width: 320, height: 568 } : { width: 1100, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await testDestinations(page);
    console.log('Passed sandbox menu navigation, reload flags and depth display.');
    await testHomeKeyboard(page);
    console.log('Passed Home repair keyboard focus and activation.');
    await testFloorControls(page);
    assert.deepEqual(errors, []);
    console.log('Passed floor-viewer restart and return.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
