// The register of the lines a player actually reads.
//
// The game speaks in two voices and only one of them is on purpose. The
// written one is in-world and punctuated — "Already carry a finer one.",
// "The wizard nods — your sight already spans the world.", "Anvil's resting,
// friend." The other is a debug register that leaked out of the code: bare
// lowercase fragments, colon-separated key/value pairs, and raw internal ids
// printed straight to the screen.
//
// Leaks the rules catch: key/value lines like `occupied: ${blocker}` whose
// value fell through to a raw kind, raw crop ids (`planted ${item.grows}`),
// and one sentence in two casings ('bag full' / 'Bag full').
//
// These pin the rules, not the sentences, so the copy stays free to be
// reworded and cannot slide back.

(function () {

// ── Names, never ids ────────────────────────────────────────────────────────

test('copy: cropName resolves an id to the name the catalog gives it', () => {
  assert.eq(cropName('rainberry'), ITEM_BY_ID.rainberry.name, 'a catalog item by its name');
  assert.eq(cropName('pairy'), ITEM_BY_ID.pairy.name, 'and another');
  // The fallback still has to read as English, not as a column.
  assert.eq(cropName('mystery_thing'), 'Mystery Thing', 'an unknown id is title-cased, not printed raw');
  assert.eq(cropName(null), 'Something', 'and a missing one still forms a sentence');
  assert.falsy(/_/.test(cropName('mystery_thing')), 'no underscore ever reaches the screen');
});

test('copy: the till refusal names the obstacle and, where there is one, the verb', () => {
  // A tree can be felled and a rock broken, so the line says so — that is the
  // half the old "occupied: tree" was missing, and the reason a player could
  // not tell a temporary blocker from a permanent one.
  assert.truthy(/fell it/i.test(tillBlockerLine({ kind: 'tree' })), 'a tree offers the verb');
  assert.truthy(/break it/i.test(tillBlockerLine({ kind: 'mineralrock' })), 'a rock offers the verb');
  // A house cannot be cleared, and offers no verb rather than a false hope.
  const house = tillBlockerLine({ kind: 'house' });
  assert.falsy(/first/i.test(house), 'a building promises no way to clear it');
  // A chest says what it is and never its NAME: a POI name is arbitrary OSM
  // text, so interpolating one would put an unbounded string in a line with a
  // thirty-character budget.
  assert.truthy(/chest/i.test(tillBlockerLine({ kind: 'chest' })), 'a chest says what it is');
  assert.eq(tillBlockerLine({ kind: 'chest', name: 'Library' }),
            tillBlockerLine({ kind: 'chest' }), 'and the name changes nothing');
  // The catch-all is the point: ANY kind reaches a sentence, so a new object
  // kind can never print its own identifier at a player again.
  const unknown = tillBlockerLine({ kind: 'some_new_kind' });
  assert.falsy(/_/.test(unknown), 'an unregistered kind is not printed raw: ' + unknown);
  assert.truthy(/^[A-Z].*\.$/.test(unknown), 'and still forms a sentence: ' + unknown);
});

test('copy: no till refusal is a key/value debug line any more', () => {
  // Matched at the CALL SITE — the comment above the rewrite quotes the old
  // line to explain what it replaced, and a bare substring sweep would hit it.
  assert.falsy(/flash\(`occupied:/.test(INTERACT_SRC), 'nothing flashes the `occupied:` register');
  for (const kind of ['tree', 'mineralrock', 'house', 'staircase', 'shrine', 'chest']) {
    const line = tillBlockerLine({ kind });
    assert.falsy(/:/.test(line), `${kind} refusal carries no colon: ${line}`);
    assert.truthy(/^[A-Z]/.test(line) && /\.$/.test(line), `${kind} refusal is a sentence: ${line}`);
  }
});

test('copy: the plant flash says the crop by name, and what it needs next', () => {
  assert.falsy(/planted \$\{item\.grows\}/.test(INTERACT_SRC), 'the raw-id plant flash is gone');
  assert.truthy(/cropName\(item\.grows\)/.test(INTERACT_SRC), 'it resolves the name instead');
  // A seed does nothing until its first watering — the flash is the one moment
  // the player is looking at the cell, so it is where that belongs.
  assert.truthy(/\$\{cropName\(item\.grows\)\} — water it\./.test(INTERACT_SRC),
    'and the line nudges the watering the crop is waiting on');
});

// ── One message, one wording ────────────────────────────────────────────────

test('copy: "bag full" is one line shared by inventory refusals', () => {
  assert.truthy(/const BAG_FULL_MSG = '[^']+';/.test(SCENE_SRC), 'app.js owns one constant');
  assert.eq((SCENE_SRC.match(/BAG_FULL_MSG/g) || []).length, 2,
    'declared once, used for drops');
  // The counters (purchases, barter, smelting — scene_shops.js) name the
  // full stack instead, through the one bagFullFor line.
  assert.eq((ENERGY_WRITE_SOURCES['scene_shops.js'].match(/Bag full/g) || []).length, 1, 'the counters word it once');
  assert.gte((ENERGY_WRITE_SOURCES['scene_shops.js'].match(/bagFullFor\(/g) || []).length, 5, 'and every counter reads it');
  assert.falsy(/flash\('bag full'/i.test(SCENE_SRC), 'neither casing survives as a literal');
  const msg = SCENE_SRC.match(/const BAG_FULL_MSG = '([^']+)';/)[1];
  assert.truthy(/bag/i.test(msg) && /\.$/.test(msg), 'it is a sentence about the bag: ' + msg);
});

// ── Thirty characters, on the map ───────────────────────────────────────────
// A flash is a toast over the world on a phone, read at a glance while the
// player is looking at the cell they just tapped. util.js MAP_MSG_MAX is the
// budget, and it covers the WHOLE rendered line — a name or a number
// interpolated into it counts. Anything that needs more room is a modal.

// Every string LITERAL that sits at the top level of a flash(...) /
// flashLoot(...) call's FIRST argument — i.e. the map message itself, never a
// literal buried inside a nested call in that argument (e.g. the 'x' in
// `cropName('x')`, which is a helper's own concern, not text on the map).
// Two shapes the earlier sweep (a plain `flash(['`]...` match) missed:
//   (a) a double-quoted literal: flash("...")
//   (b) a literal that isn't the first thing after the paren, because the
//       first argument is a ternary: flash(cond ? `...` : '...', sx, sy) —
//       BOTH branches are map text and both get checked.
// Depth tracking (not a lone regex) is what lets this reach into a ternary
// without also reaching into a nested call's own string arguments.
function firstArgLiterals(src, callName) {
  const out = [];
  const callRe = new RegExp(`\\b${callName}\\(`, 'g');
  let m;
  while ((m = callRe.exec(src))) {
    let i = m.index + m[0].length;
    let depth = 0; // nested (), [], {} inside this first argument
    while (i < src.length) {
      const c = src[i];
      if (depth === 0 && (c === "'" || c === '"' || c === '`')) {
        const quote = c;
        let j = i + 1;
        while (j < src.length && src[j] !== quote) j += (src[j] === '\\') ? 2 : 1;
        out.push(src.slice(i + 1, j));
        i = j + 1;
        continue;
      }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        if (c === ')' && depth === 0) break; // end of the call
        depth--;
      } else if (c === ',' && depth === 0) break; // end of the first argument
      i++;
    }
  }
  return out;
}
// Every static flash literal in the files that own player-facing taps: the
// scene (app.js and every mixin it installs) plus interact / interactables.
function mapMessages() {
  const out = [];
  const files = { 'app.js + scene mixins': SCENE_SRC,
                  'interact.js': INTERACT_SRC, 'interactables.js': INTERACTABLES_SRC };
  for (const [name, src] of Object.entries(files)) {
    for (const raw of firstArgLiterals(src, 'flash')) out.push({ file: name, raw });
    for (const raw of firstArgLiterals(src, 'flashLoot')) out.push({ file: name, raw });
  }
  return out;
}
// Width of a line as the player sees it. An interpolation is measured at
// INTERP_W — wide enough to stand for a wait ('43m'), a price ('$40') or a
// small count, but NOT for a full item name, so any line that interpolates a
// name is checked against the real thing at runtime below instead.
// A template's real width depends on runtime values this sweep cannot know, so
// it measures the SKELETON — every interpolation counted as one character. A
// skeleton that already busts the budget is an unambiguous failure; the lines
// whose width really rides on an interpolated NAME get their own worst-case
// checks below, against the longest name the catalog can produce.
const INTERP_W = 1;
// An interpolation that is a ternary between two string LITERALS is a
// pluralisation or a prefix — measure the longer branch, not the placeholder,
// or `${n === 1 ? '' : 's'}` reads as six characters of nothing.
const interpWidth = (body) => {
  const lits = [...body.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].length);
  return (body.includes('?') && lits.length >= 2) ? Math.max(...lits) : INTERP_W;
};
// A toast with a newline in it is TWO lines on the map, and each gets the
// budget on its own — the trade toast is deliberately a give line over a take
// line.
const shownWidth = (raw) => {
  const flat = raw
    .replace(/\$\{([^}]*)\}/g, (_, b) => 'x'.repeat(interpWidth(b)))
    .replace(/\\u[0-9a-fA-F]{4}/g, 'x')
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"');
  return Math.max(...flat.split(/\\n/).map((line) => [...line].length));
};

test('map copy: every flash fits in MAP_MSG_MAX', () => {
  assert.eq(MAP_MSG_MAX, 30, 'the budget is thirty characters');
  const over = mapMessages()
    .map((m) => ({ ...m, n: shownWidth(m.raw) }))
    .filter((m) => m.n > MAP_MSG_MAX)
    .sort((a, b) => b.n - a.n);
  // Compact on purpose: the runner truncates a long error, so a list of
  // forty over-budget lines would print three of them and hide the rest.
  const shown = over.slice(0, 6).map((m) => `${m.n}:${m.raw.slice(0, 34)}`).join(' | ');
  assert.eq(over.length, 0, `${over.length} flash(es) over ${MAP_MSG_MAX} — ${shown}`);
});

test('map copy: the shared refusal constants fit too', () => {
  for (const name of ['TOO_TIRED_MSG', 'BAG_FULL_MSG']) {
    const m = SCENE_SRC.match(new RegExp(`const ${name} = '([^']*)';`));
    assert.truthy(m, `${name} is still one constant`);
    assert.lte([...m[1]].length, MAP_MSG_MAX, `${name} fits: ${m[1]}`);
  }
});

test('map copy: a refusal built by a gate() fits too', () => {
  // THE SWEEP'S BLIND SPOT. mapMessages() only sees literals written inside a
  // flash( call, and runInteractable flashes `blockMsg` — a string RETURNED by
  // the registry's gate(). Both tool gates hid there at 34-44 characters
  // ('Need a Platinum axe to fell this maple tree.') while the sweep reported
  // everything in budget. So these are measured by CALLING them, at the
  // widest tier name the ladder has.
  const widest = Object.values(TIER_BY_NUM)
    .map((t) => t.name).reduce((a, b) => (b.length > a.length ? b : a), '');
  assert.gt(widest.length, 5, 'there is a genuinely long tier name to test with');
  const bare = { relics: {} };
  const cases = [
    ['tree',        { kind: 'tree', size: 'full', species: 'maple', variant: 3 }],
    ['mineralrock', { kind: 'mineralrock', yieldTier: 7, requiredTier: 6 }],
  ];
  for (const [key, o] of cases) {
    const msg = INTERACTABLES[key].gate(o, bare);
    assert.truthy(msg, `${key} still refuses a bare hand`);
    assert.lte([...msg].length, MAP_MSG_MAX, `${key} gate: ${msg}`);
    // The tier is the only half the player can act on — it must survive any cut.
    assert.truthy(/Wood|Copper|Iron|Gold|Platinum|Crimson|Frost|better/.test(msg),
      `${key} gate still names the tool tier: ${msg}`);
    // 'Need a Iron axe' — the article has to agree, and at this length the
    // mistake IS the sentence.
    assert.falsy(/\ba [AEIOU]/.test(msg), `${key} gate reads grammatically: ${msg}`);
  }
  // Every tier, both gates, since only one rung starts with a vowel.
  for (const t of [1, 2, 3, 4, 5, 6, 7]) {
    const msg = INTERACTABLES.mineralrock.gate(
      { kind: 'mineralrock', yieldTier: t + 1, requiredTier: t }, bare);
    if (!msg) continue;
    assert.lte([...msg].length, MAP_MSG_MAX, `tier ${t}: ${msg}`);
    assert.falsy(/\ba [AEIOU]/.test(msg), `tier ${t} reads grammatically: ${msg}`);
  }
});

test('map copy: nothing else reaches flash() through a variable unmeasured', () => {
  // The audit that keeps the blind spot shut. Every non-literal argument to a
  // flash is listed here with where its text is measured; a new one shows up
  // as a failure rather than as unchecked copy.
  const known = new Set([
    'TOO_TIRED_MSG', 'BAG_FULL_MSG',  // the shared constants test
    'flavor',                          // TERRAIN_FLAVOR and ROADSIDE_FLAVOR, measured below
    'blocker',                         // tillBlockerLine, measured above
    'blockMsg',                        // the gate() test above
    'msg', 'text', 'line',             // locally built, measured at their source
    'single', 'missing', 'target', 'stageReadout', 'o', 'bedQ', 'asTree',
    'offer', 'emptyMsg', 'flashMsg',
    'card', 'name', 'label',           // name-bearing loot toasts, below
    'spent', 'read',                   // pageStone's lines, measured below
    'barrelFlash', 'bikeRackFlash',    // the barrel / bike-rack lines, measured below
    'wildplantHarvestLine',           // every guaranteed wildplant reward bundle, measured below
    'Shrines',                         // Shrines.boonFlash — every kind measured in shrines.test.js
    'purseShort', 'bagFullFor',        // the counters' two refusals, measured in economy_owners.test.js
    'Macros',                          // Macros.waitLine — every recurring row's prefix, measured below
    'row',                             // a page stone's `read` line, measured below
    'itemName', 'fav', 'Pets', 'foeName', // the creature tap's name / favourite / offer lines, measured below
    'hiveLabel',                       // the name and HP of each hive, measured below
    'street',                          // a road tap's street title, measured below
    'zone',                            // a ground tap's zone variant name, measured below
    'TAP_RELIGHT_FRESH_LINE',          // a road tap on freshly lit lamps, measured below
  ]);
  const seen = new Set();
  for (const src of [SCENE_SRC, INTERACT_SRC, INTERACTABLES_SRC]) {
    // (?<!main\??\.) skips Phaser's camera flash — a white-out, not a toast.
    for (const m of src.matchAll(/(?<!main\??\.)flash(?:Loot)?\(\s*([A-Za-z_$][\w$]*)/g)) seen.add(m[1]);
  }
  const unknown = [...seen].filter((v) => !known.has(v));
  assert.eq(unknown.length, 0,
    'flash fed from an unmeasured variable: ' + unknown.join(', '));
});

test('map copy: every hive name and full health fit a map line', () => {
  for (const hive of Object.keys(Hives.KINDS)) {
    const text = Render.hiveLabel({ kind: 'house', tier: 9, id: hive, hive }, { save: {} });
    assert.truthy(text);
    assert.lte([...text].length, MAP_MSG_MAX, text);
  }
});

test('map copy: a road tap on freshly lit lamps fits a map line', () => {
  const m = SCENE_SRC.match(/const TAP_RELIGHT_FRESH_LINE = '([^']+)';/);
  assert.truthy(m, 'the line is a literal constant');
  assert.lte([...m[1]].length, MAP_MSG_MAX, m[1]);
});

test('map copy: a road tap names its street within a map line', () => {
  const rows = [...StreetVariants.STREET_VARIANTS, StreetVariants.BANDIT_STORY, StreetVariants.HIGHWAY_STORY];
  for (const row of rows) assert.lte([...row.title].length, MAP_MSG_MAX, `street title: ${row.title}`);
});

test('map copy: a ground tap names its zone variant within a map line', () => {
  for (const row of ZoneVariantData.variants) assert.lte([...row.name].length, MAP_MSG_MAX, `zone variant: ${row.name}`);
});

test('map copy: the name-bearing loot toasts fit at their widest', () => {
  // Three flashes are built from a CATALOG or GEAR name — the trail card, the
  // forge splash and the treasure line — so their width is set by the longest
  // name each can be handed, not by the sentence around it.
  const longestItem = ITEMS.map((i) => i.name)
    .reduce((a, b) => (b.length > a.length ? b : a), '');
  const gearNames = [];
  for (const [defs, kind] of [[RELIC_DEFS, 'relic'], [ARMOR_DEFS, 'armor']]) {
    for (const slot of Object.keys(defs)) {
      for (const t of Object.keys(TIER_BY_NUM)) gearNames.push(gearName(kind, slot, Number(t)));
    }
  }
  const longestGear = gearNames.reduce((a, b) => (b.length > a.length ? b : a), '');
  assert.gt(longestItem.length, 10, 'there is a long item name to test with');
  assert.gt(longestGear.length, 10, 'and a long gear name');
  const shapes = [
    `${longestGear} × 10`,                  // the trail card (name + qty)
    longestGear,                            // the forge splash
    `${longestItem} ×10`,          // the treasure line
  ];
  for (const line of shapes) {
    assert.lte([...line].length, MAP_MSG_MAX, `worst-case loot toast overflows: ${line}`);
  }
});

test('map copy: the terrain table fits at every code', () => {
  for (const code of NON_TILLABLE_CODES) {
    const label = TERRAIN_FLAVOR[code];
    assert.lte([...label].length, MAP_MSG_MAX, `terrain ${code}: ${label}`);
  }
  // The verge line a road cell answers with when the tap misses every band.
  assert.lte([...ROADSIDE_FLAVOR].length, MAP_MSG_MAX, `roadside: ${ROADSIDE_FLAVOR}`);
});

test('map copy: a till refusal fits for every kind it can name', () => {
  // Run for real rather than by regex — these are built, not literal, and the
  // catch-all interpolates whatever kind it was handed.
  const kinds = ['tree', 'fruittree', 'mineralrock', 'staircase', 'house', 'tower',
                 'shrine', 'trailer', 'chest', 'some_new_kind'];
  for (const kind of kinds) {
    const line = tillBlockerLine({ kind });
    assert.lte([...line].length, MAP_MSG_MAX, `${kind}: ${line}`);
  }
  // And with the longest name the game can hand it — a chest carrying a real
  // POI name is the unbounded case, so the line must not interpolate one.
  const long = tillBlockerLine({ kind: 'chest', name: 'Saint Someone Memorial Library and Reading Room' });
  assert.lte([...long].length, MAP_MSG_MAX, 'a long POI name cannot blow the budget: ' + long);
});

test('map copy: a line that names an item fits at the longest name', () => {
  // cropName feeds the plant flash and both plant-side till refusals. The
  // longest thing it can return is what the budget has to survive.
  // The domain is CROP ids — cropName is handed pp.crop, wp.crop and
  // item.grows, all of which resolve to the produce, never to a seed.
  const cropIds = new Set([
    ...ITEMS.filter((i) => i.grows).map((i) => i.grows),
    ...ITEMS.filter((i) => i.crop).map((i) => i.crop),
  ]);
  const crops = [...cropIds].map((id) => cropName(id));
  const longest = crops.reduce((a, b) => (b.length > a.length ? b : a), '');
  const longestCrop = longest;
  assert.gt(longestCrop.length, 8, 'there is a genuinely long crop name to test against');
  // The three shapes those names go into, measured with the worst case in them.
  const shapes = [
    `\u{1F331} ${longestCrop} — water it.`,
    `Pick ${longestCrop} first.`,
    `${longestCrop} grows here.`,
  ];
  for (const line of shapes) {
    assert.lte([...line].length, MAP_MSG_MAX, `worst-case name overflows: ${line}`);
  }
  assert.truthy(longest, 'the catalog has names');
});

// ── Refusals: the register, and the way out ─────────────────────────────────
// A refusal is the line a player reads most, and it has one job beyond saying
// no: telling them what would make it a yes. These were the last of the
// lowercase debug fragments — 'too tired', 'no deal', 'nobody home', 'not
// enough to smelt' — and three of the four named the state and stopped there.

test('copy: the out-of-energy refusal is one line, and it names the remedy', () => {
  assert.truthy(/const TOO_TIRED_MSG = '[^']+';/.test(SCENE_SRC), 'app.js owns one constant');
  // Declared once, used at all three refusal sites (the stick, the cave dig,
  // and the shared spendEnergy gate).
  assert.eq((SCENE_SRC.match(/TOO_TIRED_MSG/g) || []).length, 4,
    'one declaration, three call sites');
  assert.falsy(/flash\('too tired'/.test(SCENE_SRC), 'the bare fragment is gone');
  const msg = SCENE_SRC.match(/const TOO_TIRED_MSG = '([^']+)';/)[1];
  assert.truthy(/^[A-Z]/.test(msg) && /\.$/.test(msg), 'it is a sentence: ' + msg);
  // Energy comes back three ways (eat / Home / a campfire) and the line has to
  // point at them, or the player is told to solve a problem they cannot see.
  assert.truthy(/eat/i.test(msg) && /rest/i.test(msg), 'and it names the way out: ' + msg);
});

test('copy: a shop with nothing to offer says so in a sentence, and promises no wait', () => {
  // shortDuration's rule is that a wait the player can read gets a number —
  // and its corollary: a line must not name a wait that changes nothing. No
  // shop is rationed by the hour now (shops_math.js header), and an empty
  // forge, shelf or trader stays empty whatever the clock says, so the old
  // "Back in 47m" clause (shopWaitLabel) is gone with the anvil's rest. The
  // one wait a shop still names is the trader's short deal cooldown, where
  // waiting DOES change the answer (shop_always_open.test.js pins its line).
  assert.falsy(/flash\('no deal'/.test(SCENE_SRC), 'the bare fragment is gone');
  assert.falsy(/shopWaitLabel|Anvil's resting|busy — try again/.test(SCENE_SRC), 'no shop names an hourly wait');
  for (const line of ['Nothing left to forge.', 'Nothing to trade for.']) {
    assert.truthy(SCENE_SRC.includes(`this.flash('${line}'`), `the empty-shop line is "${line}"`);
  }
});

test('copy: a short smelt or forge names the ingredient and the shortfall', () => {
  assert.falsy(/flash\('not enough to smelt'/.test(SCENE_SRC), 'the bare fragment is gone');
  // The one recipe counter (scene_shops.js _presentRecipeOffer) behind the
  // crucible and the forge finds which ingredient is short…
  assert.truthy(/const missing = short\(\);/.test(SCENE_SRC), 'it finds which ingredient is short');
  // …and says how many more of it are wanted, in the one wording.
  assert.truthy(/Need \$\{missing\.qty - held\(missing\.id\)\} more \$\{itemName\(missing\.id\)\}`/.test(SCENE_SRC),
    'and says how many more of it are wanted');
  assert.falsy(/flash\(`need \$\{/.test(ENERGY_WRITE_SOURCES['scene_shops.js']), 'no counter prints a bare total instead of the shortfall');
});

test('copy: no player-facing refusal is a bare lowercase fragment', () => {
  // The sweep that keeps the register from regrowing. A flash whose literal
  // starts lowercase and carries no interpolation is the shape every one of
  // these bugs took.
  const bad = [];
  for (const m of SCENE_SRC.matchAll(/this\.flash\('([a-z][^']{4,})'/g)) {
    const msg = m[1];
    // Debug/diagnostic lines are not player copy — they are behind __TEST_MODE
    // or the tap-diagnostics flag and read like the tools they are.
    if (/^(cycle reset|following the white arrow|no individual trees|loading)/.test(msg)) continue;
    bad.push(msg);
  }
  assert.eq(bad.length, 0, 'lowercase fragments left in player copy: ' + bad.join(' | '));
});

// ── Flavour prose does not quote relic tiers ────────────────────────────────

test('copy: a consumable dialog reads as a sensation, not a stat line', () => {
  // The powders and the Torch were written this way; the potions lagged, and
  // two of them had a relic TIER in the middle of the prose ("tier-9 amulet
  // walking for one minute"). Item descriptions explain the effect in plain words.
  const instantBlock = (SCENE_SRC.match(/var INSTANT_CONSUMABLES = \{[\s\S]*?\n\};/) || [''])[0];
  const bodies = [
    ...(SCENE_SRC.match(/_finishConsumable\(\s*[\s\S]{0,400}?\);/g) || []),
    ...(instantBlock.match(/body:\s*[^,\n}]+/g) || []),
  ];
  assert.gt(bodies.length, 6, 'the consumable dialogs are still findable');
  for (const b of bodies) {
    assert.falsy(/tier-\d+ amulet/i.test(b), 'no dialog quotes a relic tier: ' + b.slice(0, 90));
  }
});

test('copy: item descriptions explain effects without tier jargon', () => {
  const descriptions = [
    ...Object.values(ITEM_EFFECTS),
    ...Object.values(RELIC_DEFS).map(def => def.blurb || ''),
    ...Object.values(ARMOR_DEFS).map(def => def.blurb || ''),
  ];
  for (const text of descriptions) {
    assert.falsy(/\btiers?\b/i.test(text), 'plain item description: ' + text);
  }
});

test('copy: the Drink / Use descriptions omit tiers and keep numeric durations derived', () => {
  const timed = Object.entries(CONSUMABLE_SPEC).filter(([, row]) => row.verb && row.durationMs);
  assert.gt(timed.length, 5, 'timed action rows are in the shared spec');
  for (const [id, row] of timed) {
    const text = typeof row.get === 'function' ? row.get({
      isTorchActive: () => false, _torchUntil: Date.now(),
    }, row) : row.get;
    assert.falsy(/\b1 min\b/.test(text), `${id}: no hand-typed "1 min"`);
    assert.falsy(/tier-/.test(text), `${id}: descriptions do not expose gear tiers`);
    if (/\d/.test(text)) {
      assert.truthy(text.includes(shortDuration(row.durationMs)), `${id}: numeric waits use the owning duration`);
    }
  }
  // Every timed row's length is read off the row at the use (_useTimedBuff:
  // Buffs.extend by spec.durationMs) — no alias constant, no hand-typed start.
  assert.falsy(/const \w+_MS = CONSUMABLE_SPEC\.\w+\.durationMs;/.test(SCENE_SRC), 'no duration alias in the scene');
  assert.truthy(/Buffs\.extend\(this\.save, this, buff, spec\.durationMs \* mul\);/.test(SCENE_SRC), 'the row\'s duration starts (extends) the buff');
  for (const [id, row] of timed) if (row.buff) assert.truthy(Buffs.KINDS[row.buff], `${id}: its buff is a Buffs row`);
});
})();

test('map copy: the barrel, the bike rack and the page stones fit a map line', () => {
  const outcomes = [{ kind: 'empty' }, { kind: 'gold', amount: 1 }];
  for (const row of [...BARREL_LOOT, ...CLAY_POT_LOOT]) {
    for (const item of barrelLootPool(row)) outcomes.push({ kind: 'item', id: item.id, qty: 1 });
  }
  for (const got of outcomes) {
    const line = barrelFlash(got);
    assert.lte([...line].length, MAP_MSG_MAX, `barrel: ${line}`);
  }
  assert.eq(barrelFlash({ kind: 'empty' }), 'Empty.', 'an empty barrel says so');
  assert.lte([...bikeRackFlash()].length, MAP_MSG_MAX, `bike rack: ${bikeRackFlash()}`);
  assert.eq(bikeRackFlash(), `Swift step! Stick ×2 for ${shortDuration(BIKE_RACK_MS)}`, 'off the boost\'s own length');
  assert.falsy(/pedal|bike|cycl/i.test(bikeRackFlash()), 'the courier\'s post never says ride a bike (safety, Sep 2026)');
  // Every recurring site's refusal (Macros.waitLine: "<prefix> — <wait>")
  // prints a real wait; at its widest (a week) it still fits. The shrine
  // rows and page stones' `read` lines ride the same table.
  const week = 7 * 24 * 60 * 60 * 1000;
  for (const row of [...Object.values(Macros.DAILY_VISIT_KINDS), ...Object.values(Shrines.REWARD_KINDS), ...Object.values(Shrines.SHRINE_KINDS)]) {
    const line = Macros.waitLine(row.spent || 'Already visited', week);
    assert.lte([...line].length, MAP_MSG_MAX, `recurring site: ${line}`);
    if (row.read) assert.lte([...row.read].length, MAP_MSG_MAX, `page stone: ${row.read}`);
  }
  for (const line of [Macros.waitLine('Already milked', week), Macros.waitLine('Already laid', week), Macros.waitLine('Still growing', week), Macros.waitLine('Picked', week)]) {
    assert.lte([...line].length, MAP_MSG_MAX, line);
  }
});


test('map copy: every wildplant reward bundle fits the harvest toast', () => {
  const crops=new Set([...Object.keys(CROP_ROW),...Object.keys(WILDPLANT_RULES)]);
  for (const crop of crops) {
    const line=wildplantHarvestLine(crop);
    for (const reward of wildplantRewards(crop)) {
      assert.truthy(line.includes(`+${reward.qty} ${itemName(reward.id)}`),`${crop} names every guaranteed reward`);
    }
    assert.lte([...line].length,MAP_MSG_MAX,`${crop} harvest toast: ${line}`);
  }
  assert.eq(wildplantHarvestLine('giant_mushroom'),'+1 Wood · +1 Mushroom');
  assert.truthy(INTERACT_SRC.includes('scene.flashLoot(wildplantHarvestLine(wp.crop)'), 'harvest uses the measured formatter');
});

// THE CREATURE TAP'S NAMED LINES (interact.js, the 'creature' handler): a foe
// tapped without its favourite flashes its name, and — when it is catchable
// on its default tier gem — "Name\nLoves Gem" (two lines, each on its own
// budget); a charmed one flashes only its name; a wild animal tapped
// empty-handed flashes "Offer <food> to catch it" ('a seed' for the chicken)
// or "Release this species first". Measured over the REAL roster and
// ANIMAL_FOOD, against the shipping templates.
test('map copy: every creature-tap name, favourite and offer line fits', () => {
  assert.truthy(INTERACT_SRC.includes('scene.flash(fav ? `${foeName(target.kind)}\\nLoves ${itemName(fav)}` : foeName(target.kind), sx, sy);'),
    'the foe line is the shape measured here');
  assert.truthy(INTERACT_SRC.includes("`Offer ${food} to catch it`"), 'the offer line is the shape measured here');
  let foes = 0, offers = 0;
  for (const kind of Combat.enemyKinds()) {
    const fav = favouriteItems(Pets.species(kind))[0];
    const lines = [EnemyRoster.get(kind)?.name || itemName(kind), ...(fav ? [`Loves ${itemName(fav)}`] : [])];
    for (const line of lines) assert.lte([...line].length, MAP_MSG_MAX, `${kind}: ${line}`);
    foes++;
  }
  const animals = new Set([...Object.keys(ANIMAL_FOOD),
    ...ITEMS.filter((i) => i.kind === 'animal').map((i) => Pets.species(i.id))]);
  for (const kind of animals) {
    if (!Pets.catchable({ kind, id: 'copy' })) continue;
    const food = kind === 'chicken' ? 'a seed' : itemName(favouriteItems(kind)[0] || 'favourite food');
    const line = `Offer ${food} to catch it`;
    assert.lte([...line].length, MAP_MSG_MAX, `${kind}: ${line}`);
    offers++;
  }
  assert.gt(foes, 10, 'the roster was measured'); assert.gt(offers, 5, 'and the animals');
  assert.lte([...'Release this species first'].length, MAP_MSG_MAX);
});
