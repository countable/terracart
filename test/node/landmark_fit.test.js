(() => {
  const C = Math.cos(Math.PI / 6), box = { faces: [] };
  const corners = [[0, 0, 0], [50, 0, 0], [50, 20, 0], [0, 20, 0], [0, 0, 20], [50, 0, 20], [50, 20, 20], [0, 20, 20]].map(([x, y, z]) => ({ x, y, z, tu: 0, tv: 0 }));
  for (const ids of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]])
    for (const t of [[0, 1, 2], [0, 2, 3]]) box.faces.push({ points: t.map(i => corners[ids[i]]) });

  test('landmark fit: placeShell seats a landmark uniformly at the lot centroid', () => {
    const lot = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }];
    const m = BuildingLowPoly.placeShell(box, lot);
    assert.lt(Math.hypot(m.center.x - 50, m.center.y - 40), 1e-6, 'seated at lot centroid');
    assert.gt(m.height, 0, 'positive shell height');
    const scale = m.height / (20 * C);
    for (let i = 0; i < m.faces.length; i++) {
      const dst = m.faces[i].points, src = box.faces[i].points;
      for (let j = 0; j < 3; j++) {
        const k = (j + 1) % 3;
        const source = Math.hypot(src[j].x - src[k].x, (src[j].y - src[k].y) * .5, (src[j].z - src[k].z) * C);
        const actual = Math.hypot(dst[j].x - dst[k].x, dst[j].y - dst[k].y, dst[j].z - dst[k].z);
        assert.lt(Math.abs(actual - source * scale), 1e-6, 'uniform scale preserved');
      }
    }
  });
})();
