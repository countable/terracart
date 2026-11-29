// Static creeping vines. Player-planted toxic seeds save as overlays; no live growth loop.
(function (root) {
  'use strict';
  const markRevision = scene => { scene._vineRevision = (scene._vineRevision || 0) + 1; };
  function seat(scene, x, y, street, allowCut = false) {
    const W = root.WorldGen, at = worldMetersToTileCell(scene, x, y);
    const e = W.tileCache.get(W.tileKey(at.tx, at.ty));
    if (!e || e.status !== 'ready' || e.depth > 0) return null;
    const N = e.cellsPerEdge, ix = at.ix, iy = at.iy, i = iy * N + ix;
    if (street && root.StreetVariants?.placementOwner(e, N)?.(ix, iy) !== street) return null;
    if ((e.zone?.coverage || e.zone?.idx)?.[i] || e.zone?.under?.present?.[i] || e.zone?.under?.[i]) return null;
    if (!W.isSpawnCell(e.grid, N, N, ix, iy, W.spawnOptsOf(e), 'hazard') || W.isRoadTerrain(e.grid[i]) || e.roadMask?.[i]) return null;
    if (root.HomeVariant?.contains(scene, x, y) || root.HomeVariant?.discardedAt(scene, x, y)) return null;
    let occupied = false;
    for (const prop of ['objects', 'wildplants']) W.forEachItemInBox(e, prop, x - scene.cellM / 2, y - scene.cellM / 2, x + scene.cellM / 2, y + scene.cellM / 2, o => {
      if (allowCut && o._creepingVine && (o.picked || o.burned || (scene.save.picked || []).includes(o.id)
          || (scene.save.burnedObjects || []).includes(o.id))) return;
      if (Math.abs(o.x - x) < scene.cellM / 2 && Math.abs(o.y - y) < scene.cellM / 2) occupied = true;
    });
    for (const key of ['barricades', 'furniture', 'fires', 'fruittrees', 'scarecrows', 'planted', 'magicTraps'])
      if ((scene.save[key] || []).some(o => !(o.depth > 0) && Math.abs(o.x - x) < scene.cellM / 2 && Math.abs(o.y - y) < scene.cellM / 2)) occupied = true;
    return occupied ? null : { e, ix, iy };
  }
  const plantSeat = (scene, x, y) => scene.depth ? null : seat(scene, x, y, null, true);
  function plant(scene, x, y) {
    if (scene.depth || !scene.save) return null;
    const target = plantSeat(scene, x, y); if (!target) return null;
    const save = scene.save;
    save.creepingVines ||= [];
    const at = worldMetersToTileCell(scene, x, y);
    let serial = save.creepingVines.length;
    const prefix = `planted_vine:${at.tx}:${at.ty}:${target.ix}:${target.iy}:`;
    while ((save.picked || []).includes(prefix + serial) || (save.burnedObjects || []).includes(prefix + serial)) serial++;
    const id = prefix + serial;
    const p = root.WorldGen.makeWildplant('creeping_vine', x, y, id, {
      _creepingVine: true, _vineColony: id, _plantArt: 'creeping_vine',
      _ix: target.ix, _iy: target.iy, depth: 0 });
    target.e.wildplants ||= [];
    target.e.wildplants.push(p); save.creepingVines.push({ ...p });
    markRevision(scene);
    return p;
  }
  function tick(scene) {
    if (scene.depth || !scene.save || !(scene.viewSize > 0)) return;
    const saved = scene.save.creepingVines;
    if (!saved || !saved.length) return;
    const W = root.WorldGen, save = scene.save;
    const a = viewAnchorWorldM(scene), radius = scene.viewSize / 2 / CELL_PX * scene.cellM;
    const lo = worldMetersToTileCell(scene, a.x - radius, a.y - radius), hi = worldMetersToTileCell(scene, a.x + radius, a.y + radius);
    for (let ty = lo.ty; ty <= hi.ty; ty++) for (let tx = lo.tx; tx <= hi.tx; tx++) {
      const e = W.tileCache.get(W.tileKey(tx, ty));
      if (!e || e.status !== 'ready' || e.depth > 0 || e._vineSave === save) continue;
      e._vineSave = save;
      const ids = new Set(e.wildplants.map(p => p.id));
      let rehydrated = false;
      for (const p of saved) {
        const at = worldMetersToTileCell(scene, p.x, p.y);
        if (at.tx === tx && at.ty === ty && !ids.has(p.id)) { e.wildplants.push({ ...p }); rehydrated = true; }
      }
      if (rehydrated) markRevision(scene);
    }
  }
  root.CreepingVines = Object.freeze({ tick, seat, plantSeat, plant });
})(typeof window !== 'undefined' ? window : globalThis);
