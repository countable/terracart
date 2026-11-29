(function () {
  test('wall surfaces: WebGL renderer batches vertices with pooled commands and texture UVs', () => {
    const previous = window.Phaser, verts = [];
    const glTex = { glTexture: { id: 1 } };
    const atlas = { source: [glTex] };
    const matrix = { getX: (x, y) => x + 10, getY: (x, y) => y + 20 };
    const camera = { alpha: 0.5, addToRenderList() {} };
    const pipeline = {
      shouldFlush: () => false, flush() {},
      setTexture2D: tex => tex.id,
      batchVert(x, y, u, v, unit, effect, tint) { verts.push({ x, y, u, v, unit, tint }); }
    };
    const renderer = { pipelines: { get: () => pipeline, set: () => pipeline, preBatch() {}, postBatch() {} } };
    window.Phaser = {
      GameObjects: { GetCalcMatrix() { return { calc: matrix }; } },
      Renderer: { WebGL: { Utils: { getTintAppendFloatAlpha: (c, a) => [c, a] } } }
    };
    try {
      const target = { renderWebGL() {}, alpha: 0.5 };
      WallSurfaceRenderer.install({}, target, atlas);
      const face = { points: [{ u: 0, v: 0 }, { u: 1, v: 0 }, { u: 0, v: 1 }] };
      WallSurfaceRenderer.paint(target, 0, 0, 32, 0, 0, 16, 0xabcdef, 0.5, face);
      const command = target._wallTriangles[0];
      target.renderWebGL(renderer, target, camera);
      assert.eq(verts.length, 3);
      assert.eq(verts[0].x, 10); assert.eq(verts[0].y, 20);
      assert.eq(verts[1].u, 1); assert.eq(verts[2].v, 1);
      assert.eq(verts[0].unit, 1);
      target._wallTriangles.length = 0;
      WallSurfaceRenderer.paint(target, 4, 0, 36, 0, 4, 16, 0xffffff, 1);
      assert.eq(target._wallTriangles[0], command, 'ordinary wall commands are pooled across repaints');
      target.renderWebGL(renderer, target, camera);
      assert.eq(verts.length, 6);
      assert.eq(verts[3].u, WallMaterials.WHITE.u, 'untextured walls sample the solid white texel');
    } finally { window.Phaser = previous; }
  });

  test('wall surfaces: untextured targets fall back to flat Graphics fillTriangle', () => {
    const calls = [];
    const target = {
      fillStyle(color, alpha) { calls.push(['style', color, alpha]); },
      fillTriangle(...pts) { calls.push(['tri', ...pts]); }
    };
    WallSurfaceRenderer.paint(target, 0, 0, 10, 0, 0, 10, 0x123456, 0.8);
    assert.eq(calls.length, 2);
    assert.eq(calls[0][1], 0x123456);
    assert.eq(calls[1].slice(1).join(','), '0,0,10,0,0,10');
  });
})();
