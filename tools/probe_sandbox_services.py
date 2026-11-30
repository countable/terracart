#!/usr/bin/env python3
"""Exercise service transactions in an isolated live sandbox browser profile.

Uses actual scene methods and modal buttons, never replaces service handlers.
Each case resets only its own save ledgers. Reports include failed assertions
and browser errors so subsequent independent cases still run.
"""
import argparse
import asyncio
import json
from pathlib import Path
from playwright.async_api import async_playwright

async def probe(args):
    args.output.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, executable_path=args.chromium)
        page = await browser.new_page(viewport={'width': 1100, 'height': 900})
        errors, failed_requests, cases = [], [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('response', lambda response: failed_requests.append([response.status, response.url]) if response.status >= 400 else None)
        await page.add_init_script("sessionStorage.setItem('terracart.safetySeen','1');localStorage.setItem('terracart.introSeen','1')")
        await page.goto(args.url, wait_until='domcontentloaded')
        await page.wait_for_function("window.__game?.scene.getScene('map')?._sandboxLabelData?.length", timeout=90000)
        await page.wait_for_timeout(1500)
        await page.evaluate("""() => {
          window.s=__game.scene.getScene('map'); s.scene.pause(); s.save.money=100000;
          window.fixture = kind => {
            const found=[...WorldGen.tileCache.values()].flatMap(e=>e.objects||[])
              .find(o=>macroFor(o)?.kind===kind);
            if (!found) throw Error('Missing authored service fixture: '+kind);
            return found;
          };
          window.dress = kind => ({kind:Macros.KIND_DIALOG[kind].modal,art:Macros.KIND_DIALOG[kind].art});
          window.workshop=[...WorldGen.tileCache.values()].flatMap(e=>e.objects||[])
            .find(o=>o.kind==='house'&&!o._sandboxWreck&&!s.houseShopRole(o)&&!s.isStarterShop(o));
          if(!workshop)throw Error('Missing authored workshop candidate');
          s.save.restoredHouses[workshop.id]='workshop';
        }""")

        async def js(code):
            return await page.evaluate('() => {'+code+'}')

        async def dismiss():
            await js("document.querySelectorAll('#offer-modal,#message-modal,#chest-reward-modal,#scholar-modal,#sleep-modal').forEach(e=>e.remove());s._syncModalGate();")

        async def click(label):
            button = page.locator('#offer-modal').get_by_role('button', name=label, exact=True)
            await button.last.click(timeout=5000)

        async def run(name, action):
            try:
                await dismiss()
                details=await action()
                cases.append({'name': name, 'ok': True, 'details': details})
            except Exception as exc:
                cases.append({'name': name, 'ok': False, 'error': str(exc)})
                await page.screenshot(path=str(args.output/(name+'-failure.png')))

        async def books():
            await js("""
              s.save.booksRead=Macros.SCHOLAR_BOOKS_PER_PRIZE;s.save.money=100000;
              s.save.inv=s.save.inv.filter(item=>!isTome(item.id));s.save.selSlot=-1;
              window.scholar=fixture('scholar');window.tome=Macros.scholarStock(s.save)[0];
              if(!tome)throw Error('Reading Books did not unlock a tome');
              window.tomeBefore=Inventory.count(s.save,tome);window.scholarMoney=s.save.money;
              s._presentScholar(0,0,scholar,dress('scholar'));
            """)
            await click('Buy')
            result=await js("return {read:s.save.booksRead,tome,delta:Inventory.count(s.save,tome)-tomeBefore,spent:scholarMoney-s.save.money,stock:Macros.scholarStock(s.save)};")
            assert result['read']==3 and result['delta']==1 and result['spent']>0,result
            assert result['tome'] in result['stock'],result
            return result

        async def bank():
            await js("window.bank=fixture('bank');s.save.coinBurstClaimed={};s.save.money=100;window.bankBefore=s.save.money;window.dividend=Macros.bankDividend(s.save);s._presentBank(0,0,bank,dress('bank'));")
            await click('Collect')
            result=await js("return {gain:s.save.money-bankBefore,dividend,used:Macros.serviceUsedToday(s.save,bank.id)};")
            assert result['gain']==result['dividend'] and result['used'],result
            await dismiss()
            await js("s._presentBank(0,0,bank,dress('bank'));")
            assert not await page.locator('#offer-modal').count(),'Daily bank opened twice'
            return result

        async def inn():
            await js("window.inn=fixture('inn');s.save.coinBurstClaimed={};s.save.energy=50;window.__innBefore=s.save.money;window.__innPrice=Macros.innPrice(s.getMaxEnergy()-s.save.energy);s._presentInn(0,0,inn,dress('inn'));")
            await js("s.scene.resume();")
            await click('Rest')
            await page.wait_for_timeout(2500)
            await js("s.scene.pause();")
            result=await js("return {energy:s.save.energy,max:s.getMaxEnergy(),spent:__innBefore-s.save.money,price:__innPrice,wait:Rest.waitMs(s.save)};")
            assert result['energy']==result['max'] and 0<result['spent']<=result['price'] and result['wait']>0,result
            await dismiss()
            await js("s.save.energy=50;s._presentInn(0,0,inn,dress('inn'));")
            assert not await page.locator('#offer-modal').count(),'Daily inn opened again'
            return result

        async def training():
            await js("window.hall=fixture('training');window.discipline=Macros.trainingKindFor(hall);s.save.training={};window.memories=s.save.discovered;s.save.discovered={};s._presentTraining(0,0,hall,dress('training'));")
            disabled=await page.locator('#offer-modal').get_by_role('button',name='Train',exact=True).is_disabled()
            assert disabled,'Training accepted zero memories'
            await dismiss()
            await js("s.save.discovered=memories;s._presentTraining(0,0,hall,dress('training'));")
            await click('Train')
            result=await js("return {kind:discipline,level:Combat.trainingLevel(s.save,discipline)};")
            assert result['level']==1,result
            return result

        async def curio():
            await js("s.save.donated=[];window.curioId=Macros.curioCollection().find(id=>Inventory.count(s.save,id)>0);if(!curioId)throw Error('No curio stocked');s.save.selSlot=s.save.inv.findIndex(i=>i.id===curioId);window.curioBefore=Inventory.count(s.save,curioId);s._presentCurio(0,0,fixture('curio'),dress('curio'));")
            await click('Donate')
            result=await js("return {id:curioId,given:Macros.curioDonated(s.save,curioId),spent:curioBefore-Inventory.count(s.save,curioId)};")
            assert result['given'] and result['spent']==1,result
            return result

        async def guild():
            await js("s.save.coinBurstClaimed={};s.save.quests={byCastle:{},assigned:{}};window.guild=fixture('guildhall');window.guildMoney=s.save.money;s._presentGuildhall(0,0,guild,dress('guildhall'));")
            await click('Accept')
            posted=await js("window.guildQuest=Macros.guildQuest(s.save,guild);return {target:guildQuest?.target,need:guildQuest?.need,reward:guildQuest?.reward};")
            assert posted['target'] and posted['need']==1,posted
            await js("guildQuest.have=guildQuest.need;s._presentGuildhall(0,0,guild,dress('guildhall'));")
            await click('Claim Reward')
            result=await js("return {posted:guildQuest.target,gain:s.save.money-guildMoney,reward:guildQuest.reward,used:Macros.serviceUsedToday(s.save,guild.id),cleared:!Macros.guildQuest(s.save,guild)};")
            assert result['gain']==result['reward'] and result['used'] and result['cleared'],result
            return result

        async def chapel():
            await js("window.chapel=fixture('chapel');s.save.coinBurstClaimed={};(s.save.storySeen||={})['macro:chapel:'+chapel.id]=true;s.save.inv=s.save.inv.filter(i=>i.id!=='wood');(s.save.chestHold||={})[chapel.id]={id:'wood',n:1};window.woodBefore=Inventory.count(s.save,'wood');INTERACTABLES.chest.custom({scene:s,save:s.save,sx:0,sy:0,dirty:false},chapel);")
            await page.wait_for_timeout(250)
            result=await js("return {used:Macros.serviceUsedToday(s.save,chapel.id),permanent:s.save.opened.includes(chapel.id),gain:Inventory.count(s.save,'wood')-woodBefore,reward:!!document.getElementById('chest-reward-modal')};")
            assert result['used'] and not result['permanent'] and result['gain']==1 and result['reward'],result
            await dismiss()
            await js("INTERACTABLES.chest.custom({scene:s,save:s.save,sx:0,sy:0,dirty:false},chapel);")
            assert not await page.locator('#chest-reward-modal').count(),'Chapel paid twice in a day'
            return result

        async def crafting():
            await js("s.save.selSlot=s.save.inv.findIndex(i=>i.id==='fireball_scroll');s._throwReadyAt=0;if(!s.useFireballScroll())throw Error('Scroll refused');s._shots=[];")
            await dismiss()
            await js("if(homeRecipeLocked(s.save,'fireball_scroll'))throw Error('Used scroll still locked');window.scrollBefore=Inventory.count(s.save,'fireball_scroll');window.blankBefore=Inventory.count(s.save,'blank_scroll');s.presentWorkshop(0,0,workshop,'fireball_scroll');")
            await click('Craft')
            result=await js("return {made:Inventory.count(s.save,'fireball_scroll')-scrollBefore,spent:blankBefore-Inventory.count(s.save,'blank_scroll')};")
            assert result=={'made':1,'spent':1},result
            return result

        async def crate():
            await js("""
              window.fort=[...WorldGen.tileCache.values()].flatMap(e=>e.objects||[])
                .find(o=>o.tier===11&&o.id!==Delivery.fortId(s.save));
              if(!fort)throw Error('Missing Quartermaster fort');
              (s.save.unlockedForts||={})[fort.id]=true;s.save.money=1000;
              window.crateBefore={money:s.save.money,inv:JSON.stringify(s.save.inv)};
              s.presentFortCrate(0,0,fort);
            """)
            await click('Open Crate')
            result=await js("return {title:document.getElementById('chest-reward-modal')?.innerText||'',money:s.save.money,changed:s.save.money!==crateBefore.money||JSON.stringify(s.save.inv)!==crateBefore.inv,cost:ShopsMath.FORT_CRATE_COST};")
            assert 'Mystery Crate!' in result['title'] and result['changed'],result
            return result

        async def pets():
            result=await js("""
              const entry=[...WorldGen.tileCache.values()].find(e=>(e.creatures||[]).some(c=>c.id.startsWith('released_')&&c.kind==='cat'));
              const pet=entry?.creatures.find(c=>c.id.startsWith('released_')&&c.kind==='cat');
              if(!pet)throw Error('No sandbox released cat');
              const id=petPickupItemId(pet),before=Inventory.count(s.save,id),money=s.save.money;
              const handled=pickUpPet(s,s.save,pet,0,0);
              return {handled,delta:Inventory.count(s.save,id)-before,caught:s.save.caught.includes(pet.id),
                absent:![...WorldGen.tileCache.values()].some(e=>e.creatures?.some(c=>c.id===pet.id)),moneyChanged:s.save.money!==money};
            """)
            assert result['handled'] and result['delta']==1 and result['caught'] and result['absent'] and not result['moneyChanged'],result
            return result

        async def bottle():
            await js("window.bottle=[...WorldGen.tileCache.values()].flatMap(e=>e.objects||[]).find(o=>o._sandboxProbe==='shore-bottle');if(!bottle)throw Error('Missing bottle');s.save.tipsRead=0;INTERACTABLES.bottle.custom({scene:s,save:s.save,sx:0,sy:0},bottle);")
            assert await page.locator('#message-modal').count(),'Bottle did not display its page'
            result=await js("return {opened:s.save.opened.includes(bottle.id),pages:s.save.tipsRead,hidden:isSpent(bottle,spentSets(s,s.save))};")
            assert result['opened'] and result['pages']==1 and result['hidden'],result
            await dismiss()
            await js("INTERACTABLES.bottle.custom({scene:s,save:s.save,sx:0,sy:0},bottle);")
            assert not await page.locator('#message-modal').count(),'Bottle reread'
            assert await js('return s.save.tipsRead;')==1
            return result

        async def nest():
            result=await js("""
              const bush=[...WorldGen.tileCache.values()].flatMap(e=>e.wildplants||[]).find(o=>o._sandboxProbe==='nest');
              if(!bush)throw Error('Missing nest bush');
              const contents=nestBushContents(bush.id),baby=contents.item;
              const before=baby?Inventory.count(s.save,baby):0;
              s.playerM.x=bush.x-s.startWorldM.x;s.playerM.y=bush.y-s.startWorldM.y;
              s.save.selSlot=-1;s.save.energy=s.getMaxEnergy();
              (s.save.storySeen||={})['tool:chop']=true;
              const accepted=TAP_HANDLERS.find(h=>h.name==='wildplant').try({scene:s,save:s.save,wm:{x:bush.x,y:bush.y},sx:0,sy:0});
              if(!s._workProgress)throw Error('Nest did not start chopping: '+accepted);
              const complete=s._workProgress.onComplete;s.cancelWorkProgress();complete();
              return {contents,picked:s.save.picked.includes(bush.id),babyDelta:baby?Inventory.count(s.save,baby)-before:null,
                occupant:[...WorldGen.tileCache.values()].flatMap(e=>e.creatures||[]).find(c=>c.id==='nest_'+bush.id)?.kind};
            """)
            assert result['picked'],result
            if result['contents']['type']=='baby':
                assert result['babyDelta']==1,result
            else:
                assert result.get('occupant'),result
            return result

        async def pet_growth():
            result=await js("""
              const all=[...WorldGen.tileCache.values()].flatMap(e=>e.creatures||[]);
              const baby=all.find(c=>c.id==='released_chicken_sandbox_growth_0');
              const adult=all.find(c=>c.id==='released_chicken_sandbox_growth_1');
              if(!baby||!adult)throw Error('Missing chicken growth fixtures');
              const born=baby.born,feeds=baby.favouriteFeeds;
              const young=SpriteLayout.isBabyPet(baby),grown=SpriteLayout.isBabyPet(adult);
              const ids=[petPickupItemId(baby),petPickupItemId(adult)],money=s.save.money;
              const counts=ids.map(id=>Inventory.count(s.save,id));
              pickUpPet(s,s.save,baby,0,0);pickUpPet(s,s.save,adult,0,0);
              const deltas=ids.map((id,i)=>Inventory.count(s.save,id)-counts[i]);
              const row=s.save.released.find(r=>r.id===baby.id);
              const retained=!!row&&row.born===born&&row.favouriteFeeds===feeds;
              s.save.selSlot=s.save.inv.findIndex(i=>i.id===ids[0]);
              const released=TAP_HANDLERS.find(h=>h.name==='release').try({scene:s,save:s.save,sx:0,sy:0,
                cwmx:baby.x,cwmy:baby.y,cell:s.cellAt(baby.x,baby.y)});
              const restored=[...WorldGen.tileCache.values()].flatMap(e=>e.creatures||[]).find(c=>c.id===baby.id);
              return {young,grown,ids,deltas,retained,released,restored:!!restored,
                sameGrowth:restored?.born===born&&restored?.favouriteFeeds===feeds,moneyChanged:s.save.money!==money};
            """)
            assert result['young'] and not result['grown'] and result['ids']==['baby_chicken','shiny_chicken'],result
            assert result['deltas']==[1,1] and result['retained'] and result['released'] and result['restored'] and result['sameGrowth'] and not result['moneyChanged'],result
            return result

        for name, action in [('bank-daily-vault-dividend',bank),('scholar-tome-shop',books),('guildhall-quests-lane',guild),('quartermaster-mystery-crate',crate),('workshop',crafting),('inn',inn),('chapel',chapel),('curio',curio)]:
            await run(name,action)
        await page.screenshot(path=str(args.output/'services.png'))
        report={'cases':cases,'pageerrors':errors,'failedRequests':failed_requests}
        (args.output/'report.json').write_text(json.dumps(report,indent=2)+'\n')
        await browser.close()
        print(json.dumps(report,indent=2))
        assert all(case['ok'] for case in cases) and not errors and not failed_requests, 'Service probe failed; see report.json'

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url',default='http://127.0.0.1:8123/index.html?sandbox=true&sandboxZone=practice')
    parser.add_argument('--chromium',default='/usr/bin/chromium')
    parser.add_argument('--output',type=Path,default=Path.home()/'.artifacts/sandbox-week-2026-10-03/services')
    asyncio.run(probe(parser.parse_args()))
