// Exercise the conversation offer-home flow and compact resident inspection.
// node tools/probe_npc_housing.cjs [http://127.0.0.1:8000/]
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const output = process.env.OUT_DIR || path.join(os.homedir(), '.artifacts', 'npc-housing');

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true,
    args: ['--no-sandbox', '--ozone-platform=headless', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 900, height: 1100 }, serviceWorkers: 'block' });
    const page = await context.newPage(), errors = [], failedRequests = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('response', response => { if (response.status() >= 400) failedRequests.push([response.status(), response.url()]); });
    await page.addInitScript(() => {
      window.__DAYLIGHT = 1;
      sessionStorage.setItem('terracart.safetySeen', '1');
      localStorage.setItem('terracart.introSeen', '1');
      localStorage.setItem('terracart.howtoSeen', '1');
    });
    const url = new URL(process.argv[2] || 'http://127.0.0.1:8000/');
    url.searchParams.set('sandbox', 'true');
    url.searchParams.set('skipStory', 'true');
    url.searchParams.set('skipTutorial', 'true');
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__scene?._bootOverlayGone, null, { timeout: 120000 });
    const setup = await page.evaluate(() => {
      const s = __scene;
      s.scene.pause();
      document.querySelectorAll('.game-modal,[id$="-modal"],#story,#howto').forEach(e => e.remove());
      s._syncModalGate();
      s._setRestZoom(1, 1);
      const entry = [...WorldGen.tileCache.values()].find(e => e.objects?.some(o => o.id.includes('house_RESIDENTIAL_7_7')));
      const house = entry?.objects.find(o => o.id.includes('house_RESIDENTIAL_7_7'));
      if (!entry || !house) throw Error('Missing authored residential house');
      window.__housingProbe = { entry, house };
      s.playerM = { x: house.x - s.startWorldM.x + s.cellM, y: house.y - s.startWorldM.y + s.cellM * 1.5 };
      s.save.restoredHouses[house.id] = 'plain';
      (s.save.discovered ||= {})['house:' + house.id] = true;
      s.save.npcHomes = {};
      s.save.npcMet = {};
      for (const e of WorldGen.tileCache.values()) e.creatures = (e.creatures || []).filter(c => c.kind !== 'npc');
      const c = WorldGen.makeCreature('npc', house.x + s.cellM * 2, house.y + s.cellM * 2,
        'housing_probe_tilly', { ...NPC.storyNeighbour('housing_probe_tilly', 'wanderer'),
          homeX: house.x + s.cellM * 2, homeY: house.y + s.cellM * 2, _homeAnchor: '' });
      entry.creatures.push(c);
      window.__housingProbe.c = c;
      const offered = NPC.homeOffer(s, c);
      if (!offered || offered.id !== house.id) throw Error('Conversation did not find the delivered house');
      NPC.interact(s, c, 100, 100);
      return { houseId: house.id, offered: offered.id, residentBefore: NPC.residentOf(s.save, house) };
    });
    assert.equal(setup.residentBefore, null);
    await page.locator('#message-modal').getByRole('button', { name: '(offer home)', exact: true }).click();
    await page.waitForTimeout(300);
    assert((await page.locator('#message-modal').innerText()).includes('Tilly'));
    await page.locator('#message-modal').locator('button').last().click();
    const report = await page.evaluate(() => {
      const s = __scene, { house, c } = __housingProbe;
      s.drawCells(); s.drawObjects();
      const resident = NPC.residentOf(s.save, house);
      return { houseId: house.id, offered: NPC.homeOffer(s, c), resident: resident?.name,
        assignment: s.save.npcHomes[c.id], anchored: c._homeAnchor === house.id,
        retiredFurnitureModal: !document.getElementById('house-furniture-modal') };
    });
    assert.equal(report.resident, 'Tilly');
    assert.equal(report.assignment.houseId, report.houseId);
    assert(report.anchored);
    assert(report.retiredFurnitureModal);
    await page.evaluate(() => { __game.loop.wake(); });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(output, 'resident-sign.png') });
    const plaque = page.locator('.resident-plaque').filter({ has: page.locator('img[alt="Tilly"]') });
    assert.equal(await plaque.count(), 1);
    await page.evaluate(() => {
      const s = __scene, { house } = __housingProbe;
      s.shopInteract(0, 0, house);
    });
    await page.waitForSelector('#message-modal');
    const inspection = await page.locator('#message-modal').innerText();
    assert(inspection.includes("Tilly's home"));
    assert(inspection.includes('Tilly sometimes helps you water your crops.'));
    assert.equal(await page.locator('#house-furniture-modal').count(), 0);
    await page.screenshot({ path: path.join(output, 'house-inspect.png') });
    assert.deepEqual(errors, []);
    assert.deepEqual(failedRequests, []);
    const finalReport = { ...report, inspection, pageerrors: errors, failedRequests };
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(finalReport, null, 2));
    console.log(JSON.stringify({ ...finalReport, output }));
    await context.close();
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
