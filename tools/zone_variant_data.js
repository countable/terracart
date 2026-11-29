#!/usr/bin/env node
// Compile the reviewed JSON table into compact runtime data for synchronous browser loading.
// Run --write after editing docs/data/zone-variants.json; --check is read-only.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'docs/data/zone-variants.json');
const target = path.join(root, 'src/zone_variant_data.js');

const TYPES = new Set(['seeded_scatter', 'repeat_motif', 'line_grid', 'bounded_line_grid', 'concentric_rings']);
const MATERIAL_KEEP = ['kind', 'crop', 'spawnClass', 'yieldTier', 'requiredTier', 'rockVariant',
  'fallback', 'species', 'size', 'recordType', 'collection', 'deposit', 'barrel', 'barrelStyle',
  '_zoneObjectFrame', 'terrain', 'fishStock', 'tierSeed', 'rockMaterial', 'fixedLoot', 'quarryCrate', '_plantArt', 'color'];
const VARIANT_KEEP = ['id', 'zone', 'name', 'weight', 'selectable', 'ground', 'lampGlow', 'headstones',
  'caveIns', 'reef', 'shrineFrame', 'shoreTreasure', 'generated', 'quarryLayout', 'affinities',
  'shrineChance', 'entrances', 'buriedTreasureChance', 'materialLooks', 'materialFrames',
  'decorations', 'materialReplacements'];
const BG_KEEP = ['type', 'nominalDensity', 'materialDensity', 'hazardDensity', 'repeatCells',
  'gapScatter', 'spacingCells', 'horizontalMaterial', 'verticalMaterial', 'intersectionMaterial',
  'lineWidthCells', 'previewPlots', 'poiPlot', 'plots', 'plotCenters', 'materialKeepChance',
  'extentCells', 'centerCell', 'stoneRings'];
const CONN_KEEP = ['shape', 'material', 'spacingCells', 'preserveLines'];
const GUARD_KEEP = ['mode', 'kind', 'kinds', 'choices', 'count', 'offsetCells', 'proximityCells'];

function fail(message) { throw new Error(`zone variants: ${message}`); }
function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}
function packSlots(slots) { return slots.map(s => [s.at[0], s.at[1], s.material]); }

function validate(data) {
  const ids = new Set();
  function material(value) {
    if (value && Array.isArray(value.cycle)) return value.cycle.forEach(material);
    if (!data.materials[value]) fail(`unknown material ${JSON.stringify(value)}`);
  }
  for (const row of data.variants) {
    if (ids.has(row.id)) fail(`duplicate id ${row.id}`);
    ids.add(row.id);
    if (!['grove', 'stones', 'tar', 'beach', 'quarry'].includes(row.zone)) fail(`unknown zone ${row.zone}`);
    if (!(row.weight > 0)) fail(`invalid weight ${row.id}`);
    const b = row.background;
    if (!TYPES.has(b.type)) fail(`unknown layout ${b.type}`);
    const repeatPolicy = data.rules && data.rules.repeatPatternPolicy;
    if (b.type === 'repeat_motif' && repeatPolicy && !repeatPolicy.migrationPending.includes(row.id)) {
      const limit = repeatPolicy.exceptions[row.id] || repeatPolicy.maxCells;
      if (b.repeatCells.some((n, axis) => n > limit[axis])) fail(`repeat exceeds declared limit ${row.id}`);
    }
    const seen = new Set();
    for (const slot of b.slots || []) {
      const key = slot.at.join(',');
      if (seen.has(key)) fail(`duplicate background slot ${row.id}/${key}`);
      seen.add(key);
      material(slot.material);
    }
    for (const field of ['horizontalMaterial', 'verticalMaterial', 'intersectionMaterial']) {
      if (b[field]) material(b[field]);
    }
    if (b.plotCenters) material(b.plotCenters.material);
    if (b.gapScatter) {
      material(b.gapScatter.material);
      if (b.type !== 'repeat_motif' || !(b.gapScatter.chance > 0 && b.gapScatter.chance <= 1)) fail(`gap scatter ${row.id}`);
      const a = b.gapScatter.attraction;
      if (a) {
        if (!a.materials?.length || !(a.radiusCells > 0) || !(a.floor >= 0 && a.floor <= 1)) fail(`gap attraction ${row.id}`);
        a.materials.forEach(material);
      }
    }
    for (const id of Object.keys(b.materialDensity)) material(id);
    for (const id of Object.keys(b.hazardDensity || {})) material(id);
    for (const pattern of [row.poi, row.poi.whenInsideBuilding]) {
      for (const slot of pattern ? pattern.slots : []) material(slot.material);
    }
    if (row.poi.clearing) {
      const c = row.poi.clearing, outer = c.radiusCells + c.rimWidthCells;
      const expected = new Map();
      for (let y = -outer; y <= outer; y++) for (let x = -outer; x <= outer; x++) {
        const d2 = x * x + y * y;
        if (d2 && d2 <= outer * outer) expected.set(`${x},${y}`, d2 <= c.radiusCells * c.radiusCells ? c.material : c.rimMaterial);
      }
      for (const pattern of [row.poi, row.poi.whenInsideBuilding]) {
        if (pattern.slots.length !== expected.size || pattern.slots.some(s => expected.get(s.at.join(',')) !== s.material)) fail(`clearing geometry ${row.id}`);
      }
    }
    material(row.finds.material);
    if (row.connection.material) material(row.connection.material);
    if (row.finds.count !== row.finds.targets.length) fail(`find count ${row.id}`);
    if (!b.poiOrigin.cell.every(Number.isInteger)) fail(`POI origin ${row.id}`);
    const g = row.guards;
    if (['guard_find', 'guard_poi'].includes(g.mode)) {
      if (!Number.isInteger(g.count) || g.count < 1) fail(`finite guard budget ${row.id}`);
      if (!g.kind || !g.offsetCells?.length || (g.kinds && g.kinds.length !== g.count)) fail(`guard seats ${row.id}`);
      if (g.choices && !g.choices.length) fail(`guard choices ${row.id}`);
      if (g.proximityCells != null && !(g.proximityCells > 0)) fail(`guard trigger ${row.id}`);
    }
  }
}

function compile(data) {
  validate(data);
  const materials = {};
  for (const [id, m] of Object.entries(data.materials)) materials[id] = pick(m, MATERIAL_KEEP);
  const variants = data.variants.map(row => {
    const out = pick(row, VARIANT_KEEP);
    const b = pick(row.background, BG_KEEP);
    b.poiOrigin = { cell: row.background.poiOrigin.cell };
    if (row.background.slots) b.slots = packSlots(row.background.slots);
    out.background = b;
    if (row.poi.clearing) {
      out.poi = { clearing: row.poi.clearing };
    } else {
      const poi = { slots: packSlots(row.poi.slots || []) };
      const inside = row.poi.whenInsideBuilding;
      if (inside && JSON.stringify(inside.slots) !== JSON.stringify(row.poi.slots)) {
        poi.whenInsideBuilding = { slots: packSlots(inside.slots || []) };
      }
      out.poi = poi;
    }
    out.finds = { material: row.finds.material, count: row.finds.count, targets: row.finds.targets };
    out.connection = pick(row.connection, CONN_KEEP);
    out.guards = pick(row.guards, GUARD_KEEP);
    return out;
  });
  return { materials, variants, quarryLayouts: data.quarryLayouts };
}

function format(compiled) {
  const lines = [
    '// Generated by tools/zone_variant_data.js from docs/data/zone-variants.json. Do not edit.',
    '(function (root) {',
    '  root.ZoneVariantData = {',
    '    materials: {',
  ];
  const matEntries = Object.entries(compiled.materials);
  matEntries.forEach(([k, v], i) => {
    lines.push(`      ${JSON.stringify(k)}: ${JSON.stringify(v)}${i + 1 < matEntries.length ? ',' : ''}`);
  });
  lines.push('    },');
  lines.push('    variants: [');
  compiled.variants.forEach((v, vi) => {
    const { background, poi, finds, connection, guards, ...meta } = v;
    const head = JSON.stringify(meta).slice(1, -1);
    const tail = vi + 1 < compiled.variants.length ? ',' : '';
    lines.push(`      { ${head},`);
    lines.push(`        background: ${JSON.stringify(background)},`);
    lines.push(`        poi: ${JSON.stringify(poi)},`);
    lines.push(`        finds: ${JSON.stringify(finds)},`);
    lines.push(`        connection: ${JSON.stringify(connection)},`);
    lines.push(`        guards: ${JSON.stringify(guards)} }${tail}`);
  });
  lines.push('    ],');
  lines.push(`    quarryLayouts: ${JSON.stringify(compiled.quarryLayouts)}`);
  lines.push('  };');
  lines.push('})(typeof window !== "undefined" ? window : globalThis);');
  return lines.join('\n') + '\n';
}

if (require.main === module) {
  const data = JSON.parse(fs.readFileSync(source, 'utf8'));
  const output = format(compile(data));
  if (process.argv.includes('--write')) {
    fs.writeFileSync(target, output);
    console.log(`Generated ${data.variants.length} zone variants (${output.split('\n').length - 1} lines).`);
  } else {
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== output) {
      fail('generated data is stale; run node tools/zone_variant_data.js --write');
    }
    console.log(`${data.variants.length} zone variants match their canonical JSON.`);
  }
}

module.exports = { compile, format, validate };
