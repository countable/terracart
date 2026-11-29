"""Browser regression for the floor viewer → playable sandbox handoff.

Run with python3 test/floor_sandbox_smoke.py [--url http://localhost:8765] [--phone].
"""
import argparse
import asyncio
import json

from playwright.async_api import async_playwright


async def main(base_url, phone):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path='/usr/bin/chromium',
            headless=True,
            args=['--no-sandbox'],
        )
        viewport = {'width': 390, 'height': 844} if phone else {'width': 1100, 'height': 900}
        page = await browser.new_page(viewport=viewport, is_mobile=phone, has_touch=phone)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        def check_asset(message):
            if message.type == 'warning' and message.text.startswith('asset '):
                errors.append(message.text)
        page.on('console', check_asset)
        await page.add_init_script("""
            sessionStorage.setItem('terracart.skipSafety', 'granted');
            sessionStorage.setItem('terracart.safetySeen', '1');
            localStorage.setItem('terracart.introSeen', '1');
        """)

        async def wait_for_sandbox():
            await page.wait_for_function(
                "window.__game?.scene.getScene('map')?._sandboxMode",
                timeout=90000,
            )

        async def wait_for_play_button():
            await page.wait_for_function(
                "!document.querySelector('#playSandbox').disabled",
                timeout=90000,
            )

        for depth in [0, 2, 6]:
            errors.clear()
            await page.goto(f'{base_url}/tools/floor-viewer.html?seed=1')
            await page.wait_for_function(
                "document.querySelector('#status').textContent.startsWith('Ready')",
                timeout=90000,
            )
            if phone and depth == 0:
                await page.evaluate("""() => {
                    const map = document.querySelector('#cv').getBoundingClientRect();
                    const controls = document.querySelector('#bar').getBoundingClientRect();
                    if (map.width !== innerWidth || map.bottom > controls.top + 1)
                        throw new Error('Portrait controls cover the map');
                    const labels = [...document.querySelectorAll('#regionLabels .region-label')];
                    if (!labels.length || labels.some(label => {
                        const b = label.getBoundingClientRect();
                        return b.left < map.left - 1 || b.right > map.right + 1
                            || b.top < map.top - 1 || b.bottom > map.bottom + 1;
                    })) throw new Error('Floor captions are missing or clipped');
                }""")
            if depth:
                await page.locator('#floorSeg button').nth(depth).click()
                await wait_for_play_button()
            if await page.locator('#vPlus').is_enabled():
                await page.locator('#vPlus').click()
                await wait_for_play_button()
            original = await page.evaluate("""depth => {
                const entry = WorldGen.tileCacheFor(depth).get(WorldGen.tileKey(0, 0));
                return {
                    grid: Array.from(entry.grid),
                    objects: entry.objects.map(object => object.id),
                    greeter: entry.creatures.some(c => c.id === 'chicken_greeter_0_0'),
                };
            }""", depth)
            await page.evaluate("""() => {
                localStorage.setItem('terracart.save.v4.floor-test', JSON.stringify({coins: 12345}));
                localStorage.setItem('terracart.saves', JSON.stringify({
                    active: 'floor-test',
                    slots: [{
                        id: 'floor-test', key: 'terracart.save.v4.floor-test',
                        name: 'Test', createdAt: 1, lastPlayedAt: 1,
                    }],
                }));
            }""")
            await page.locator('#playSandbox').click()
            await wait_for_sandbox()
            await page.wait_for_timeout(2500)
            result = await page.evaluate("""() => {
                const scene = __game.scene.getScene('map');
                const entry = WorldGen.tileCache.get(WorldGen.tileKey(0, 0));
                return {
                    depth: scene.depth,
                    pos: scene.playerToWorldCell(),
                    grid: Array.from(entry.grid),
                    objects: entry.objects.map(object => object.id),
                    kit: scene.save.relics,
                    errors: document.querySelector('#bootload-cap')?.textContent,
                };
            }""")
            assert result['depth'] == depth, result
            assert result['pos']['tx'] == 0 and result['pos']['ty'] == 0, result['pos']
            overlap = len(set(original['objects']) & set(result['objects']))
            print(json.dumps({
                'depth': depth,
                'pos': result['pos'],
                'gridChanges': sum(a != b for a, b in zip(original['grid'], result['grid'])),
                'originalObjects': len(original['objects']),
                'keptObjects': overlap,
                'errors': errors,
                'kit': result['kit'],
            }), flush=True)
            assert not errors, errors
            assert original['grid'] == result['grid']
            assert overlap == len(original['objects'])

            if depth == 0:
                await page.evaluate('''expectedGreeter => {
                    const scene = __game.scene.getScene('map');
                    const entry = WorldGen.tileCache.get(WorldGen.tileKey(0, 0));
                    // Runtime lair guards stay in the shared entry even while Home suppresses them.
                    const inside = [...entry.objects, ...entry.creatures.filter(c => !c._surfaceInactive), ...entry.wildplants]
                        .filter(o => HomeVariant.contains(scene, o.x, o.y));
                    if (inside.some(o => !HomeVariant.allows(scene, o))) throw new Error('Active uncurated Home content');
                    if (!inside.some(o => o.id === 'npc_wanderer_0_0')) throw new Error('Tilly missing');
                    // The generated map may still be waiting for the post-tutorial chicken.
                    const chicken = entry.creatures.some(c => c.id === 'chicken_greeter_0_0');
                    if (chicken !== expectedGreeter) throw new Error('Starter chicken changed during handoff');
                    if (chicken && !Quests.starterAllDone(scene.save)) throw new Error('Starter chicken arrived early');
                }''', original['greeter'])
                before = await page.evaluate("JSON.stringify(__game.scene.getScene('map').playerM)")
                pad = await page.locator('#move-pad').bounding_box()
                await page.mouse.move(pad['x'] + pad['width'] * .85, pad['y'] + pad['height'] * .5)
                await page.mouse.down()
                await page.wait_for_timeout(700)
                await page.mouse.up()
                after = await page.evaluate("JSON.stringify(__game.scene.getScene('map').playerM)")
                assert before != after, 'Player should move'
            await page.evaluate("persistSave(__game.scene.getScene('map').save); flushSave()")
            assert await page.evaluate(
                "JSON.parse(localStorage.getItem('terracart.save.v4.floor-test')).coins"
            ) == 12345
            await page.reload()
            await wait_for_sandbox()
            assert await page.evaluate("__game.scene.getScene('map').depth") == depth

        await page.goto(f'{base_url}/index.html?sandbox=true')
        await page.wait_for_function(
            "window.__game?.scene.getScene('map')?._sandboxLabelData?.length",
            timeout=90000,
        )
        assert not errors, errors
        print('Movement, reload, save isolation and default sandbox passed.', flush=True)
        await browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://localhost:8765', help='Game server base URL')
    parser.add_argument('--phone', action='store_true', help='Use a portrait phone viewport')
    args = parser.parse_args()
    asyncio.run(main(args.url.rstrip('/'), args.phone))
