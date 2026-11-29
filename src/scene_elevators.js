// Home's elevator lives in the Home menu on the surface; underground floors
// keep their dungeon elevator shaft so the player can return Home or jump floors.
class SceneElevators {
  _elevatorHomePosition() {
    return this.homeWorldPos({ anyDepth: true, fallbackStart: true, anyKind: true });
  }

  openElevator(stair) {
    const depth = this.depth || 0;
    const { wrap, box, mount, mkBtn } = this.makeModalShell('elevator-modal', {
      kind: 'note', kindLabel: 'Elevator', art: 'progression_elevator', onClose: () => {}, closeLabel: 'Leave',
    });
    const unlocked = Elevators.unlockedFloors(this.save);
    const serves = depth === 0 || unlocked.includes(depth);
    const destinations = serves ? unlocked.filter(floor => floor !== depth) : [];
    if (serves && depth > 0) destinations.unshift(0);
    const surfaceLabel = this.save.starterShopId ? 'Home' : 'Starting area';
    const description = document.createElement('p');
    description.textContent = !serves ? 'The elevator is broken.'
      : destinations.length ? 'Where would you like to go?' : 'No floors unlocked yet.';
    box.appendChild(description);
    if (Elevators.isRepaired && !Elevators.isRepaired(this.save) && (depth === 0 || depth === 1)) {
      const cost = Elevators.REPAIR_COST;
      const repair = mkBtn(`Repair — ${cost.wood} wood + ${cost.rubble} stone`,
        { variant: 'primary', disabled: !Elevators.canRepair(this.save), css: 'display:block;width:100%;margin-bottom:8px;' });
      repair.addEventListener('click', event => {
        event.stopPropagation();
        if ((this.depth || 0) !== depth || !Elevators.repair(this.save)) return;
        persistSave(this.save);
        this.buildInventoryDOM();
        wrap.remove();
        this.openElevator(stair);
      });
      box.appendChild(repair);
      if (repair.disabled) {
        const short = document.createElement('p');
        short.style.cssText = 'font-size:12px;opacity:.85;margin:0 0 8px';
        const have = id => Inventory.count(this.save, id);
        short.textContent = `You have ${have('wood')}/${cost.wood} wood and ${have('rubble')}/${cost.rubble} stone.`;
        box.appendChild(short);
      }
    }
    for (const floor of destinations) {
      const button = mkBtn(floor === 0 ? surfaceLabel : `Floor ${floor}`, { variant: 'primary', css: 'display:block;width:100%;margin-bottom:8px;' });
      button.addEventListener('click', event => {
        event.stopPropagation();
        if ((this.depth || 0) !== depth) { wrap.remove(); return; }
        if (floor > 0 && !Elevators.unlockedFloors(this.save).includes(floor)) return;
        const anchor = Elevators.travelPosition(this.save, this._elevatorHomePosition());
        if (!anchor) return;
        wrap.remove();
        if (floor > 0 && this.cellAt && this.dugWallSet) {
          const cell = this.cellAt(anchor.x, anchor.y);
          this.dugWallSet.add(`${floor}:${cellKeyFromAbsCell(cell.cellIX, cell.cellIY)}`);
        }
        this.changeDepth(floor - depth, { ...anchor, elevator: true });
      });
      box.appendChild(button);
    }
    mount();
  }

  // On the surface, the elevator is accessed from the Home menu (no synthetic
  // surface world-object ring search). Underground, keep the dungeon lift shaft.
  ensureHomeElevatorObject() {
    if ((this.depth || 0) !== 0) { this.ensureDungeonElevatorObject(); return; }
    if (this.save?.homeElevator) delete this.save.homeElevator;
  }

  ensureDungeonElevatorObject() {
    const depth = this.depth || 0;
    if (depth !== 1 && !Elevators.unlockedFloors(this.save).includes(depth)) return;
    const anchor = Elevators.travelPosition(this.save, this._elevatorHomePosition());
    if (!anchor) return;
    const id = `dungeon_elevator:${depth}`;
    const previous = this._dungeonElevatorPosition;
    if (previous?.depth !== depth || previous.x !== anchor.x || previous.y !== anchor.y) {
      for (const tile of WorldGen.tileCache.values()) {
        const old = tile.objects?.findIndex(o => o.id === id && (o.x !== anchor.x || o.y !== anchor.y));
        if (old >= 0) tile.objects.splice(old, 1);
      }
      this._dungeonElevatorPosition = { depth, x: anchor.x, y: anchor.y };
    }
    const cell = this.cellAt(anchor.x, anchor.y);
    this.dugWallSet.add(`${depth}:${cellKeyFromAbsCell(cell.cellIX, cell.cellIY)}`);
    const tile = worldMetersToTile(this, anchor.x, anchor.y);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tile.tx, tile.ty));
    if (!entry?._spawned) return;
    if (!(entry.objects || []).some(o => o.id === id)) {
      entry.objects = entry.objects || [];
      entry.objects.push({ kind: 'staircase', elevator: true, dir: 'up', depth, id,
        x: anchor.x, y: anchor.y, _synthetic: true, playerOwned: true });
    }
  }
}
