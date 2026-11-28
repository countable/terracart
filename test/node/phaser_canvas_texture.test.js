// Phaser canvas textures keep no JS-heap copy of their pixels
// (src/phaser_canvas_texture.js), and the scene bakes reviewed building
// materials on first ask instead of warming every role and tier. Together
// they took about half the game's memory on the live map at phone size: an
// iPhone 12 tab was killed (and reloaded) when a restore pushed it over.
(function () {
  // A Phaser-shaped stub: the constructor reads the canvas back and stores
  // it, as Phaser 3.87's CanvasTexture does.
  function fakePhaser() {
    const reads = [];
    const context = {
      getImageData(x, y, w, h) {
        reads.push([x, y, w, h]);
        const data = new Uint8ClampedArray(w * h * 4);
        for (let i = 0; i < data.length; i += 4) data.set([10 + x, 20 + y, 30, 255], i);
        return { data };
      },
    };
    function CanvasTexture(manager, key, canvas, width, height) {
      this.manager = manager; this.key = key; this.context = context;
      this.width = width; this.height = height;
      this.imageData = context.getImageData(0, 0, width, height);
      this.data = this.imageData.data;
      this.buffer = this.data.buffer;
      this.pixels = new Uint32Array(this.buffer);
      this.refreshed = 0;
    }
    CanvasTexture.prototype.refresh = function () { this.refreshed++; return this; };
    function TextureManager(renderType) { this.game = { config: { renderType } }; }
    TextureManager.prototype.addCanvas = function (key, canvas) {
      return new CanvasTexture(this, key, canvas, canvas.width, canvas.height);
    };
    function Color() { this.c = null; }
    Color.prototype.setTo = function (...c) { this.c = c; return this; };
    return { reads, Phaser: { WEBGL: 2, Textures: { CanvasTexture, TextureManager }, Display: { Color } } };
  }

  test('canvas textures: a new texture drops the pixel copy Phaser read back', () => {
    const { Phaser } = fakePhaser();
    assert.truthy(PhaserCanvasTexture.install(Phaser), 'installs on a Phaser-shaped object');
    assert.falsy(PhaserCanvasTexture.install(Phaser), 'installing twice wraps nothing twice');
    const t = new Phaser.Textures.TextureManager(Phaser.WEBGL).addCanvas('k', { width: 512, height: 1024 });
    for (const key of PhaserCanvasTexture.FIELDS) assert.eq(t[key], null, key + ' is released');
  });

  test('canvas textures: update() re-uploads in WebGL without reading pixels back', () => {
    const { Phaser, reads } = fakePhaser();
    PhaserCanvasTexture.install(Phaser);
    const t = new Phaser.Textures.TextureManager(Phaser.WEBGL).addCanvas('k', { width: 8, height: 8 });
    reads.length = 0;
    t.update();
    assert.eq(reads.length, 0, 'no getImageData');
    assert.eq(t.refreshed, 1, 'the GPU copy is refreshed');
    assert.eq(t.data, null);
    const c = new Phaser.Textures.TextureManager(1).addCanvas('c', { width: 8, height: 8 });
    c.update();
    assert.eq(c.refreshed, 0, 'the Canvas renderer draws the canvas itself');
  });

  test('canvas textures: getPixel reads its one pixel from the canvas', () => {
    const { Phaser, reads } = fakePhaser();
    PhaserCanvasTexture.install(Phaser);
    const t = new Phaser.Textures.TextureManager(Phaser.WEBGL).addCanvas('k', { width: 8, height: 8 });
    reads.length = 0;
    assert.eq(t.getPixel(3.4, 5).c.join(), '13,25,30,255', 'the rounded pixel');
    assert.eq(reads.map(r => r.join()).join('|'), '3,5,1,1', 'a 1×1 read');
    reads.length = 0;
    assert.eq(t.getPixel(8, 0).c, null, 'out of bounds leaves the colour unset, as Phaser does');
    assert.eq(reads.length, 0);
  });

  test('canvas textures: the page loads the patch straight after Phaser', () => {
    const html = INDEX_HTML_SRC;
    const phaser = html.indexOf('src="vendor/phaser.js'), patch = html.indexOf('src="src/phaser_canvas_texture.js');
    assert.truthy(phaser >= 0 && patch > phaser, 'after vendor/phaser.js');
    const next = html.indexOf('<script src=', phaser + 1);
    assert.eq(next, html.indexOf('<script src="src/phaser_canvas_texture.js'), 'and before every game module');
  });

  test('authored buildings: the scene bakes reviewed materials on first ask, never a warm-up of all of them', () => {
    assert.falsy(/AuthoredBuildings\.warm\(/.test(SCENE_SRC), 'no scene code warms every registered model');
    assert.truthy(/AuthoredBuildings\.prepare\(this, \{ review: false, defer: true \}\)/.test(SCENE_SRC), 'boot only registers them');
  });
})();
