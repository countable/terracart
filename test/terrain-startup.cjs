// Startup readback budget and decoded pixel parity for terrain/road materials.
// No server, network, game loop or save is needed.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    page.on('pageerror', error => console.error(error.message));
    await page.setContent('<!doctype html><body>');
    await page.addScriptTag({ content: `
      const SpriteLayout={CELL_PX:32}, WorldGen={PATH_CLASSES:new Set(),T:{WATER:3}};
      const lerp=(a,b,t)=>a+(b-a)*t;
      const cssOf=c=>'#'+c.toString(16).padStart(6,'0');
      ${read('src/ground_materials.js')}
      ${read('src/textures.js')}
      const atlas=new Image();atlas.src='data:image/png;base64,${fs.readFileSync(path.join(root,'assets/selected-terrain/selected-terrain.png')).toString('base64')}';
    ` });
    await page.evaluate(() => atlas.decode());
    await page.addScriptTag({ content: read('src/street_variants.js') });
    await page.addScriptTag({ content: read('src/road_overlay.js') });
    const expected = JSON.parse(read('test/road-theme-pixels.json'));
    const result = await page.evaluate(rows => {
      const proto = CanvasRenderingContext2D.prototype, original = proto.getImageData;
      let reads = 0;
      proto.getImageData = function(...args) { reads++; return original.apply(this,args); };
      const start = performance.now();
      try { setSelectedTerrainSource(atlas); } finally { proto.getImageData = original; }
      const ms = performance.now() - start, startupReads = reads;
      const actual = rows.map(({id,restored}) => {
        const tile = RoadOverlay.selectedRoadTile(id,restored);
        const pixels = tile.getContext('2d').getImageData(0,0,tile.width,tile.height).data;
        let hash=2166136261; for(const v of pixels) hash=Math.imul(hash^v,16777619);
        return {id,restored,hash:(hash>>>0).toString(16)};
      });
      // Independent original per-frame sampling checks opaque colours and ties.
      const canvas=document.createElement('canvas');canvas.width=canvas.height=16;
      const ctx=canvas.getContext('2d');
      for(const [frame, ink] of selectedGroundColours) {
        ctx.clearRect(0,0,16,16);ctx.drawImage(atlas,frame*16,0,16,16,0,0,16,16);
        const data=ctx.getImageData(0,0,16,16).data, counts=new Map();let best=0,expected=0;
        for(let i=0;i<data.length;i+=4) {
          if(data[i+3]!==255)continue;
          const color=(data[i]<<16)|(data[i+1]<<8)|data[i+2],n=(counts.get(color)||0)+1;
          counts.set(color,n);if(n>best){best=n;expected=color;}
        }
        if(ink!==expected)throw Error('Ground colour changed for frame '+frame);
      }
      reads=0;proto.getImageData=function(...args){reads++;return original.apply(this,args);};
      try { for(const {id,restored} of rows)RoadOverlay.selectedRoadTile(id,restored); }
      finally { proto.getImageData=original; }
      return {actual,startupReads,rebuildReads:reads,groundColours:selectedGroundColours.size,ms};
    }, expected);
    // Compare against the original uncached draw/copy/read path. The older
    // approved fixture predates repaired-stone growth, so use its theme list
    // but evaluate pixel parity against the same current painting recipe.
    const current = read('src/road_overlay.js');
    const copied = current.replace(`const source=roadPixelSource(base);
    const pixels=g.createImageData(c.width,c.height),data=pixels.data;
    data.set(source.pixels.data);`, `g.drawImage(base,0,0);
    const pixels=g.getImageData(0,0,c.width,c.height),data=pixels.data;
    const source=stoneLuminance(data);`);
    assert.notEqual(copied, current, 'reference copies base pixels before reading');
    const reference = copied.replace('const contrast=roadPixelSource(reference);',
        "const contrast=stoneLuminance(reference.getContext('2d').getImageData(0,0,reference.width,reference.height).data);");
    assert.notEqual(reference, copied, 'reference recomputes contrast from pixels');
    await page.addScriptTag({content:reference});
    const original = await page.evaluate(rows => rows.map(({id,restored}) => {
      const tile=RoadOverlay.selectedRoadTile(id,restored);
      const pixels=tile.getContext('2d').getImageData(0,0,tile.width,tile.height).data;
      let hash=2166136261;for(const v of pixels)hash=Math.imul(hash^v,16777619);
      return {id,restored,hash:(hash>>>0).toString(16)};
    }), expected);
    assert.deepEqual(result.actual, original, 'all road palettes match the uncached pixel path');
    assert.equal(result.startupReads,17,'one terrain atlas read and sixteen shared road layouts');
    assert.equal(result.rebuildReads,0,'walking uses prepared materials without pixel reads');
    delete result.actual;
    console.log(JSON.stringify(result,null,2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
