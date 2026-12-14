// Shared destinations for sandbox query strings and design-dashboard links.
// Positions stay in sandbox.js; these names refer to its scenes and captions.
(function (root) {
  const scriptURL = typeof document !== 'undefined' ? document.currentScript?.src : null;
  const gameURL = scriptURL ? new URL('../index.html', scriptURL).href : 'index.html';
  const entries = [
    { id: 'cave-rock', label: 'L2 mining and flint', scene: 'ROCK', depth: 2 },
    { id: 'flint-field', label: 'Flint Field', scene: 'FLINT_FIELD' },
    { id: 'hives', label: 'Bee hive and six roadside hives', scene: 'HIVES' },
    { id: 'bee-hive', label: 'Daily honey and defenders', scene: 'HIVES', sub: 'DAILY HONEY' },
    { id: 'mushroom-hive', label: 'Mushroom house spawning and clearing', scene: 'HIVES', sub: 'MUSHROOM HOUSE' },
    { id: 'services', label: 'Service counters', scene: 'SERVICES' },
    ...[['inn', 'INN'], ['chapel', 'CHAPEL'], ['book-club', 'BOOK CLUB'], ['training', 'TRAINING', ['sports-service', 'sports']],
      ['guild', 'GUILD'], ['curio', 'CURIO'], ['general-store', 'GENERAL STORE'],
      ['scriptorium', 'SCRIPTORIUM'], ['apothecary', 'APOTHECARY'], ['bank', 'BANK']]
      .map(([id, sub, aliases]) => ({ id, label: sub, scene: 'SERVICES', sub, aliases })),
    ...['SWOOP', 'TRAPS', 'LUNGE', 'THEFT', 'FLEE', 'ENGULF', 'SPLIT', 'BREATH', 'BLAST', 'ELITE', 'POSSESSED', 'ASCENDANT']
      .map(sub => ({ id: `combat-${sub.toLowerCase()}`, label: sub, scene: 'COMBAT', sub })),
    { id: 'plaza', label: 'Player plaza', scene: 'PLAZA', aliases: ['grass', 'home'] },
    { id: 'encounters', label: 'Recent enemy encounters', scene: 'RESTORATION', sub: 'RECENT ENEMIES' },
    { id: 'strip-mine', label: 'Strip mine', scene: 'QUARRY', sub: 'STRIP MINE' },
    { id: 'ruins', label: 'Ruin walls', scene: 'QUARRY', sub: 'RUIN WALLS' },
    { id: 'restoration', label: 'Restoration and building upgrades', scene: 'RESTORATION' },
    { id: 'first-home', label: 'Repair a house and move in (fresh session)', scene: 'RESTORATION', sub: 'WEST WRECK', freshSave: true },
    { id: 'sleeping-temple', label: 'Sleeping meadow temple challenge', scene: 'ZONES', sub: 'MEADOW' },
    { id: 'meadow', label: 'Meadow', scene: 'ZONES', sub: 'MEADOW' },
    { id: 'crater', label: 'Destroyed crater', scene: 'ZONES', sub: 'CRATER', aliases: ['quarry-crater'] },
    { id: 'whirlwind', label: 'Whirlwind warning and knockback', scene: 'HAZARDS', sub: 'WHIRLWIND' },
    { id: 'hazards', label: 'Webs and sinkhole', scene: 'HAZARDS' },
    { id: 'cave-entrance', label: 'Cave entrance and return stairs', scene: 'HAZARDS', sub: 'CAVE ENTRANCE' },
    { id: 'cavein', label: 'Cave-in warning', scene: 'HAZARDS', sub: 'CAVE-IN ARRIVAL', depth: 1 },
    { id: 'hazards-cave', label: 'Cave hazard lab', scene: 'HAZARDS', depth: 2 },
    { id: 'hazards-deep', label: 'Deep hazard lab', scene: 'HAZARDS', depth: 3 },
    { id: 'practice', label: 'Combat practice', scene: 'PRACTICE' },
    { id: 'wands', label: 'Grass and scroll wands', scene: 'PRACTICE', sub: 'WAND PRACTICE' },
    { id: 'forage', label: 'Herbs and poisonberries', scene: 'FORAGE' },
    { id: 'bush-ambush', label: 'Moss slime bush ambush', scene: 'BUSHES' },
    { id: 'poisonberries', label: 'Poisonberry harvest and feeding', scene: 'FORAGE', sub: 'POISONBERRIES' },
    { id: 'herbs', label: 'Herbs and grass regrowth', scene: 'FORAGE', sub: 'HERBS AND REGROWTH' },
    { id: 'brewing', label: 'Magic Shop brewing', scene: 'RESTORATION', sub: 'MAGIC SHOP' },
    { id: 'forest', label: 'Forest', scene: 'FOREST' },
    { id: 'orchard', label: 'Orchard', scene: 'ORCHARD' },
    { id: 'rock', label: 'Ore deposits', scene: 'ROCK' },
    { id: 'barnyard', label: 'Barnyard', scene: 'BARNYARD' },
    { id: 'paddock', label: 'Petting paddock', scene: 'PADDOCK' },
    { id: 'beach', label: 'Beach and pier', scene: 'BEACH', aliases: ['sand', 'water', 'pier', 'shore'] },
    { id: 'wetland', label: 'Wetland', scene: 'MARSH', sub: 'WETLAND' },
    { id: 'golf', label: 'Golf course', scene: 'MARSH', sub: 'GOLF' },
    { id: 'farmland', label: 'Farmland', scene: 'FARMLAND', aliases: ['farm'] },
    { id: 'residential', label: 'Residential street', scene: 'RESIDENTIAL', aliases: ['wasteland'] },
    { id: 'school', label: 'School', scene: 'CIVIC', sub: 'SCHOOL' },
    { id: 'commercial', label: 'Commercial block', scene: 'CIVIC', sub: 'COMMERCIAL' },
    { id: 'industrial', label: 'Industrial block', scene: 'CIVIC', sub: 'INDUSTRIAL' },
    { id: 'smallhouse', label: 'Houses', scene: 'SMALLHOUSE', aliases: ['building'] },
    { id: 'park', label: 'Park', scene: 'RECREATION', sub: 'PARK' },
    { id: 'playground', label: 'Playground', scene: 'RECREATION', sub: 'PLAYGROUND' },
    { id: 'pitch', label: 'Sports pitch', scene: 'RECREATION', sub: 'PITCH' },
    { id: 'citadel', label: 'Active Citadel challenge', scene: 'CASTLE', sub: 'CASTLE' },
    { id: 'castle', label: 'Castle', scene: 'CASTLE', sub: 'CASTLE', aliases: ['building_large'] },
    { id: 'open-fort', label: 'Fort delivery board', scene: 'CASTLE', sub: 'OPEN FORT', freshSave: true },
    { id: 'fort', label: 'Fort to unlock for slots', scene: 'CASTLE', sub: 'FORT', aliases: ['building_med'], freshSave: true },
    { id: 'grove', label: 'Sacred grove', scene: 'ZONES', sub: 'SACRED GROVE', aliases: ['ancient_grove'] },
    { id: 'stones', label: 'Old stones', scene: 'ZONES', sub: 'OLD STONES', aliases: ['churchyard', 'ordered_graves'] },
    { id: 'tar', label: 'Tar yard', scene: 'ZONES', sub: 'TAR YARD', aliases: ['tar_yard', 'black_ring'] },
    ...[
      ['hedgerow', 'Hedgerow'], ['lantern', 'Lantern row'], ['burned', 'Burned row'],
      ['toadstool', 'Toadstool lane'], ['overgrown', 'Overgrown road'],
      ['orchard', 'Orchard road'], ['pilgrim', 'Pilgrim road'],
      ['thorny', 'Thorny Way'], ['snare', 'Snare lane'], ['goblin_gang', 'Goblin Gang Street'], ['barricade', 'Barricade road'],
      ['berry', 'Berry Lane'], ['pottery', 'Pottery Road'],
      ['rocky_path', 'Rocky Road'], ['grassy_lane', 'Grassy Lane'],
      ['old_growth_path', 'Old Growth Path'], ['haunted_forest_path', 'Haunt'],
      ['way_of_variety', 'Way of Variety'],
    ].map(([variant, label]) => ({ id: `${variant}-road`, label, road: variant,
      aliases: [`road:${variant}`, ...(variant === 'orchard' ? [] : [variant])] })),
    { id: 'golden-path', label: 'Golden Path', road: 'golden_path', aliases: ['golden_path', 'road:golden_path', 'golden-road', 'golden', 'road:golden'] },
    { id: 'parkpath', label: 'Park path', roadName: 'Common Walk', aliases: ['path', 'road:parkpath'] },
    { id: 'trade-road', label: 'Old trade road', roadName: 'Old Trade Road', aliases: ['road_md', 'road:street_bandit'] },
    { id: 'ancient-highway', label: 'Ancient highway', roadName: 'Ancient Highway', aliases: ['road_lg', 'road:major', 'road:street_highway'] },
    { id: 'market-road', label: 'Trade Row (Market Close)', roadName: 'Market Close', aliases: ['trade', 'road:trade'] },
    { id: 'plain-road', label: 'Plain street (Maple Street)', roadName: 'Maple Street', aliases: ['road', 'road:minor'] },
  ];
  const normalize = value => String(value || '').trim().toLowerCase().replace(/[ _]+/g, '-');
  const byName = new Map();
  for (const entry of entries) for (const name of [entry.id, entry.label, ...(entry.aliases || [])]) {
    byName.set(normalize(name), entry);
  }
  const find = key => byName.get(normalize(key)) || null;
  function href(key) {
    const entry = find(key);
    return entry ? `${gameURL}?sandbox=true&sandboxZone=${encodeURIComponent(entry.id)}` : null;
  }
  function variantHref(type, id) {
    if (!['nexus', 'road'].includes(type) || !/^[a-zA-Z0-9_-]+$/.test(id || '')) return null;
    const viewerURL = scriptURL ? new URL('../tools/floor-viewer.html', scriptURL).href : 'tools/floor-viewer.html';
    return viewerURL + '?' + new URLSearchParams({ sandboxType: type, sandboxVariant: id, play: 'true' });
  }
  root.SandboxDestinations = { entries, find, href, variantHref };
})(typeof globalThis !== 'undefined' ? globalThis : this);
