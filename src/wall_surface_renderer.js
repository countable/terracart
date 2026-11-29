// Shared textured triangle adapter for retained walls. One atlas per texture
// manager, one command list per Graphics; rotation uploads vertices, not pixels.
(function (global) {
  function install(scene, target, atlas) {
    if (atlas && target._wallAtlas !== atlas) target._wallAtlas = atlas;
    if (target._wallTriangles) return;
    if (typeof target.renderWebGL !== 'function') return;
    const texture = atlas || WallMaterials.prepare(scene);
    if (!texture) return;
    target._wallTriangles = [];
    target._wallAtlas = texture;
    target.renderWebGL = function (renderer, src, camera, parentMatrix) {
      camera.addToRenderList(src);
      const matrix = Phaser.GameObjects.GetCalcMatrix(src, camera, parentMatrix).calc;
      const pipeline = renderer.pipelines.set(renderer.pipelines.get('MultiPipeline'), src);
      renderer.pipelines.preBatch(src);
      const atlas = src._wallAtlas;
      for (const t of src._wallTriangles) {
        if (pipeline.shouldFlush(3)) pipeline.flush();
        const unit = pipeline.setTexture2D(atlas.source[0].glTexture);
        const tint = Phaser.Renderer.WebGL.Utils.getTintAppendFloatAlpha(t.color, t.alpha * src.alpha * camera.alpha);
        for (let i = 0; i < 3; i++) {
          const p = t.points[i], uv = t.uv?.[i] || WallMaterials.WHITE;
          pipeline.batchVert(matrix.getX(p.x, p.y), matrix.getY(p.x, p.y), uv.u, uv.v, unit, 0, tint);
        }
      }
      renderer.pipelines.postBatch(src);
    };
  }
  function paint(target, x1, y1, x2, y2, x3, y3, color, alpha, face) {
    if (target._wallTriangles) {
      // Heading changes repaint the same retained command list. Reuse its
      // records rather than allocating three points per triangle per frame.
      const pool = target._wallTrianglePool ||= [];
      const i = target._wallTriangles.length;
      const t = pool[i] || (pool[i] = { points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }] });
      t.points[0].x = x1; t.points[0].y = y1;
      t.points[1].x = x2; t.points[1].y = y2;
      t.points[2].x = x3; t.points[2].y = y3;
      t.uv = face?.points; t.color = face ? (face.color ?? 0xffffff) : color; t.alpha = alpha;
      target._wallTriangles.push(t);
    } else {
      target.fillStyle(face?.flatColor ?? color, alpha);
      target.fillTriangle(x1, y1, x2, y2, x3, y3);
    }
  }
  global.WallSurfaceRenderer = { install, paint };
})(window);
