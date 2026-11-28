// PHASER CANVAS TEXTURES KEEP NO PIXEL COPY.
//
// Phaser 3.87's CanvasTexture reads its whole canvas back (getImageData) when
// it is made and on every update()/draw()/clear(), and keeps that ImageData
// for getPixel. So each canvas texture held its pixels three times: the
// canvas, the GPU texture and a JS-heap copy. Measured on the live map at
// phone size, the copies were about as large as every canvas texture
// together (~110 MB). That headroom is what a 4 GB iPhone runs out of: Safari
// kills the tab and reloads it.
//
// The game never reads those fields (only Phaser's getPixel does), so a
// texture now drops them once it exists. update() uploads the canvas without
// the read-back, and getPixel reads the canvas when it is called. The
// constructor's one read still happens, so the copy is garbage at once.
//
// Loaded straight after vendor/phaser.js. Node-testable: pass a Phaser-like
// object to install().
(function (root) {
  'use strict';

  const FIELDS = ['imageData', 'data', 'pixels', 'buffer'];

  function release(texture) {
    if (!texture) return texture;
    for (const key of FIELDS) texture[key] = null;
    return texture;
  }

  function install(Phaser) {
    const CanvasTexture = Phaser?.Textures?.CanvasTexture;
    const TextureManager = Phaser?.Textures?.TextureManager;
    if (!CanvasTexture || !TextureManager || CanvasTexture.prototype.__noPixelCopy) return false;
    const proto = CanvasTexture.prototype;
    proto.__noPixelCopy = true;
    // TextureManager.createCanvas goes through addCanvas, the one place
    // Phaser makes a CanvasTexture.
    const addCanvas = TextureManager.prototype.addCanvas;
    TextureManager.prototype.addCanvas = function (...args) {
      return release(addCanvas.apply(this, args));
    };
    // Phaser's update() re-read the pixels and then refreshed the GPU copy in
    // WebGL; only the refresh is still needed.
    proto.update = function () {
      release(this);
      if (this.manager?.game?.config?.renderType === Phaser.WEBGL) this.refresh();
      return this;
    };
    // The one method that reads the stored copy fetches its pixel instead.
    proto.getPixel = function (x, y, out) {
      if (!out) out = new Phaser.Display.Color();
      const ix = Math.abs(Math.round(x)), iy = Math.abs(Math.round(y));
      if (!this.context || ix >= this.width || iy >= this.height) return out;
      const p = this.context.getImageData(ix, iy, 1, 1).data;
      out.setTo(p[0], p[1], p[2], p[3]);
      return out;
    };
    return true;
  }

  const api = { install, release, FIELDS };
  root.PhaserCanvasTexture = api;
  if (root.Phaser) install(root.Phaser);
})(typeof globalThis !== 'undefined' ? globalThis : this);
