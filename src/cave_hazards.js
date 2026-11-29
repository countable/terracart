// Cave holes delegate landing, tile prep, locking and modal flow to HazardFalls.
(function (root) {
  'use strict';
  const FALL_ENERGY_FRACTION = .25;
  const LANDING_RADIUS = 3;
  function landing(entry, hole, tileEdgeM) {
    return root.HazardFalls.landing(entry, hole, tileEdgeM, LANDING_RADIUS);
  }
  function fall(scene, hole, latitude = 0) {
    // Surface maws use the safe sinkhole transition; underground chasms take energy on acknowledgement.
    if (scene.depth === 0 && (hole.depth || 0) === 0) {
      if (root.HazardFalls.isPending(scene) || root.Conditions.flying(scene.save)) return Promise.resolve(false);
      const cell = scene.cellAt(hole.x, hole.y);
      return root.HazardFalls.fall(scene, { ...hole, depth: 0, phase: 'open',
        widthCells: 1, heightCells: 1, footprintCells: [cell] });
    }
    return root.HazardFalls.fall(scene, hole, {
      energyFraction: FALL_ENERGY_FRACTION, latitude, radius: LANDING_RADIUS,
    });
  }
  function tick(scene, latitude) {
    if (root.Conditions.flying(scene.save)) { scene._caveHoleCell = null; return; }
    if (scene.depth < 0 || root.HazardFalls.isPending(scene) || !scene.startWorldM
        || root.Combat.playerDowned(scene.save.energy) || scene._dialogOpen?.()) return;
    const p = scene.playerToWorldCell();
    const entry = root.WorldGen.tileCache.get(root.WorldGen.tileKey(p.tx, p.ty));
    if (!entry?._spawned) return;
    const key = `${scene.depth}:${p.tx}:${p.ty}:${Math.floor(p.cx)}:${Math.floor(p.cy)}`;
    if (scene._caveHoleCell === key) return;
    scene._caveHoleCell = key;
    const cell = tileCellToAbs(scene, p.tx, p.ty, Math.floor(p.cx), Math.floor(p.cy));
    const hole = root.HazardFalls.groundHoleAt(scene, entry, cell, scene.depth);
    if (hole) void fall(scene, hole, latitude);
  }
  root.CaveHazards = { FALL_ENERGY_FRACTION, LANDING_RADIUS, landing, fall, tick };
})(typeof globalThis !== 'undefined' ? globalThis : this);
