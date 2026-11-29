// Tiny shared utilities used across loot / interact / render / worldgen.
// Plain globals (no bundler). Every `rng` arg is a function returning a float
// in [0, 1); it defaults to Math.random when omitted. Each helper consumes
// exactly one rng() call so callers stay deterministic under a seeded stream.

// Uniform random element from a non-empty array.
function pickFromArray(arr, rng) {
  return arr[Math.floor((rng ?? Math.random)() * arr.length)];
}

// #game's screen rect, cached. getBoundingClientRect forces a synchronous
// style-recalc + layout, and three per-frame consumers (the delivery-house
// callouts, the work-wheel icon, the reserved-corner icons) each read it every
// frame — layout thrash interleaved with the same frame's style WRITES. The
// rect only actually changes when fitGame rescales (#game is a fixed 352×844
// box under a CSS transform), so serve a cached copy: invalidated by resize /
// visualViewport events and, belt-and-braces, re-measured once a second in
// case some rescale path escapes both listeners.
let _gameRectCache = null;
let _gameRectT = 0;
function gameScreenRect() {
  const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
  if (!_gameRectCache || now - _gameRectT > 1000) {
    const el = document.getElementById('game');
    if (!el) return null;
    _gameRectCache = el.getBoundingClientRect();
    _gameRectT = now;
  }
  return _gameRectCache;
}
if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => { _gameRectCache = null; });
  window.visualViewport?.addEventListener('resize', () => { _gameRectCache = null; });
}

// Uniform integer in the inclusive range [min, max].
function randInt(min, max, rng) {
  return min + Math.floor((rng ?? Math.random)() * (max - min + 1));
}

// === Small maths every module was re-typing ================================
// Nothing here is clever; the point is that there is ONE of each. A `clamp`
// spelled `Math.max(lo, Math.min(hi, x))` at eleven call sites is eleven
// chances to write the arguments the wrong way round, and lairs.js, textures.js
// and render.js each grew a private `clamp01` / `lerp` that says exactly what
// the one below says.
function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
function clamp01(x) { return clamp(x, 0, 1); }
function lerp(a, b, t) { return a * (1 - t) + b * t; }
// Bank a fractional gain or loss in `obj[key]` and return the WHOLE pips it
// carried past the line; the key keeps the remainder (0 ≤ r < 1, a sub-1e-9
// residue zeroed). THE one float accumulator for every per-frame drain and
// regen that pays in whole pips (a burn's fraction, the shrine regen, a foe
// walking through thorns): `whole = bankWhole(this, '_acc', rate * dt)`.
function bankWhole(obj, key, delta) {
  const total = (obj[key] || 0) + delta;
  const whole = Math.floor(total + 1e-9);
  obj[key] = total - whole > 1e-9 ? total - whole : 0;
  return whole;
}
// Fisher–Yates, in place; returns `arr`. One rng() call per swap step.
function shuffleInPlace(arr, rng) {
  const r = rng ?? Math.random;
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}
// Draw at a supplied unit position (or lazily call an RNG only for a nonempty
// weighted pool). Adapters keep their established boundary and zero-pool rules
// so extracting the arithmetic never changes seeded populations or loot draws.
function weightedPickAt(items, weightOf, position, { inclusive = false, positiveOnly = false, empty = null } = {}) {
  let total = 0, last = null;
  for (const it of items) {
    const w = weightOf(it);
    if (positiveOnly && !(w > 0)) continue;
    total += w;
    last = it;
  }
  if (!(total > 0)) return empty;
  let ticket = (typeof position === 'function' ? position() : position) * total;
  for (const it of items) {
    const w = weightOf(it);
    if (positiveOnly && !(w > 0)) continue;
    ticket -= w;
    if (inclusive ? ticket <= 0 : ticket < 0) return it;
  }
  return last;
}
// One item drawn in proportion to weightOf(item): ONE rng() call, walked by
// subtracting each weight until the remainder reaches zero (`<= 0`). Items
// weighing <= 0 are never drawn; an empty or weightless list returns null.
// Floating-point slack past the last positive weight lands on that weight.
function weightedPickBy(items, weightOf, rng) {
  return weightedPickAt(items, weightOf, rng ?? Math.random, { inclusive: true, positiveOnly: true });
}
// Degrees ↔ radians. rad2deg DIVIDES by the same constant deg2rad multiplies
// by rather than multiplying by 180/π: the two are not the same double (they
// differ by an ulp), and the sun's elevation (lighting.js) is a chain of them
// that must land on the number it has always landed on.
function deg2rad(d) { return d * (Math.PI / 180); }
function rad2deg(r) { return r / (Math.PI / 180); }

// === Countdown notation =====================================================
// ONE way to write "how long is left" anywhere in the game. Every timed thing
// the player can see — a crop's stage badge, a fruit tree's regrow, a shop's
// hourly bucket, an animal's produce cooldown, the dragon buff, the walk-home
// stick — renders through shortDuration(), so a wait never reads as a bare
// number in one place and "43m" in another. This is the same discipline as
// roadOverlayWidthM: one table both sides read.
//
// The format is deliberately tiny: the LARGEST unit that applies, and nothing
// below it — "20d", "3h", "30m", "12s". Never "1h 5m", never "0m". The unit
// letter is always present (that is the point of the helper), so a two-glyph
// number plus one letter is the widest it ever gets at a sane duration, which
// is what lets it sit in a 9px corner badge and on the move-pad's cap alike.
//
// Rounding is UP at every step, and it CASCADES: 59.5 minutes is "1h", not
// "60m", because each unit is re-derived from the one below it after that
// unit's own ceil. A wait that has not actually elapsed never reads "0" — the
// smallest non-zero duration is "1s" — so the label can't promise a thing is
// ready while the gate still refuses it. Only a genuinely finished (or
// negative) duration gives "0s"; callers that want a "✓" test for that
// themselves rather than string-matching this.
function shortDuration(ms) {
  if (!(ms > 0)) return '0s';
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.ceil(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.ceil(h / 24)}d`;
}
// The same ladder in a speaking voice — for a wait a CHARACTER SAYS (a
// neighbour's "stay away a day and they forget"), never a toast, a price
// line or a HUD label, which keep the lettered form. One unit, rounded up
// the same way, so the two can never disagree about how long.
function spokenDuration(ms) {
  if (!(ms > 0)) return 'no time at all';
  const say = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
  const s = Math.ceil(ms / 1000);
  if (s < 60) return say(s, 'a second', 'seconds');
  const m = Math.ceil(s / 60);
  if (m < 60) return say(m, 'a minute', 'minutes');
  const h = Math.ceil(m / 60);
  if (h < 24) return say(h, 'an hour', 'hours');
  return say(Math.ceil(h / 24), 'a day', 'days');
}

// One UTC boundary owns both the persistent YYYYMMDD key and the numeric day
// used for rotation/age arithmetic, so every daily mechanic flips together.
// Callers may pass a Date or epoch milliseconds.
const UTC_DAY_MS = 24 * 60 * 60 * 1000;
function _utcTimeMs(now) {
  return now instanceof Date ? now.getTime() : now;
}
function utcDayIndex(now = Date.now()) {
  return Math.floor(_utcTimeMs(now) / UTC_DAY_MS);
}
// The key is a pure function of the day index, so the last one is kept: the
// sprite pass asks every step, and a Date + ISO string + regex a step was
// churn for an answer that moves once a day.
let _utcDayKeyMemo = { day: NaN, key: '' };
function utcDayKey(now = Date.now()) {
  const ms = _utcTimeMs(now);
  const day = Math.floor(ms / UTC_DAY_MS);
  if (day === _utcDayKeyMemo.day) return _utcDayKeyMemo.key;
  const key = new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
  _utcDayKeyMemo = { day, key };
  return key;
}

// Milliseconds from `now` to the next UTC midnight - the reset the game's
// day-gated things actually run on. The castle's daily favour and the
// coin-burst POIs both key off utcDayKey(), so "come back tomorrow" can mean
// anything from a minute to 24 hours. Feeding this to shortDuration() turns
// that into the honest number ("in 23h", "in 40m").
function msToNextUtcDay(now = Date.now()) {
  const t = _utcTimeMs(now);
  const elapsed = ((t % UTC_DAY_MS) + UTC_DAY_MS) % UTC_DAY_MS;
  return UTC_DAY_MS - elapsed;
}

// === Shared hashing / seeded RNG ============================================
// One FNV-1a implementation for every id-derived hash in the game (the shiny
// roll below, the shop bucket offset, the delivery day-seed + theme pick, and
// the sandbox flora placer all share this 32-bit loop —
// same seed 2166136261 / prime 16777619 everywhere, differing only in what
// string gets salted in and what the caller does with the final uint32).
// Callers that need [0,1) divide by 4294967296 themselves; callers that need
// a bounded pick take `% n`.
function fnv1a(str) { return fnv1aFrom(2166136261, str); }

// The same loop from a caller-supplied accumulator, for the one place that
// folds a string into a hash it has already started (shops_math.js's per-lane
// rng seed: the bucket, the reroll count and the offer salt are mixed first,
// then the lane name is eaten on top). Same prime, same order — fnv1a() is
// this function seeded with the FNV offset basis, so the two can never drift.
function fnv1aFrom(seed, str) {
  let h = seed >>> 0;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
// A uint32 as a float in [0, 1) — the one division every hash-to-roll site
// used to spell out — and the string form of it (fnv1a then u01), which the
// street dressing, the zone layouts, the reef and the enemy rolls all take.
function u01(h) { return (h >>> 0) / 4294967296; }
function hash01(str) { return u01(fnv1a(str)); }
// The coordinate mix shared by low-poly material noise, wall materials and
// quarry layouts. Offsets and salt stay with each caller because they separate
// its stream; `avalanche` preserves the sites that already finalise the mix.
function hash2U01(x, y, xOffset = 0, yOffset = 0, salt = 0, avalanche = false) {
  let h = Math.imul(x + xOffset, 374761393) ^ Math.imul(y + yOffset, 668265263) ^ salt;
  if (avalanche) h = Math.imul(h ^ (h >>> 13), 1274126177);
  return u01(avalanche ? h ^ (h >>> 16) : h);
}
// The two integer finalisers behind every per-coordinate hash in the game,
// each byte-identical to the loops it replaces (a world re-rolls otherwise):
//   murmurMix32 — murmur3's fmix (0x85ebca6b / 0xc2b2ae35): worldgen.js
//     cellHash, zones.js cellU01 and the value-noise lattice below;
//   avalanche32 — the 0x7feb352d / 0x846ca68b mix laid over an fnv1a so
//     nearby string keys do not form runs (zone_variants.js's scatter
//     occupancy, enemy_habitats.js's encounter rolls).
function murmurMix32(h) {
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
function avalanche32(h) {
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

// === Smooth value noise over the plane ========================================
// A pure function of the point — no rng, no tile — so the same world point
// reads the same number from either side of a seam and on every device: two
// octaves of hashed lattice values, smoothstep-blended. Callers pass GLOBAL
// coordinates (tile · 4096 + the MVT point) scaled to their own lattice.
// `salt` shifts the second octave's lattice so two readers of the plane
// (src/zones.js's ragged edge, biome_profiles.js's flora patches) do not
// line up. Output 0..1, clustered about 0.5 (not uniform — a caller that
// wants a share of the plane takes a measured quantile, see FLORA_PATCH).
function _noiseLattice(ix, iy) {
  return u01(murmurMix32(Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1)));
}
function _valueNoise1(x, y) {
  const fx = Math.floor(x), fy = Math.floor(y);
  let u = x - fx, v = y - fy;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const a = _noiseLattice(fx, fy), b = _noiseLattice(fx + 1, fy);
  const c = _noiseLattice(fx, fy + 1), d = _noiseLattice(fx + 1, fy + 1);
  return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
}
function valueNoise2(x, y, salt = 0) {
  return 0.65 * _valueNoise1(x + salt, y - salt)
    + 0.35 * _valueNoise1(x * 2 + 17.3 + salt, y * 2 + 41.7);
}

// The OTHER string hash in the codebase: Java's `h * 31 + charCode`, seeded at
// zero. It is NOT fnv1a and must not be folded into it — it keys the little
// per-id visual desyncs (a creature's hop phase, a shiny's twinkle, a POI
// light's breath), which are cosmetic but stable, and a save-visible roll must
// never be moved onto it either.
function strHash31(str) {
  let h = 0;
  const s = String(str);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

// Seeded [0,1) generator (splitmix-style state advance + a mulberry-style
// output mix) shared by shops_math.js's per-bucket offer rng and delivery.js's
// per-day wishlist rng — both hashed a seed with fnv1a and then ran this exact
// 8-line mixer to turn it into a stream; now one copy, two seeds.
function makeRng32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 0x9e3779b1) + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    t ^= (t + Math.imul(t ^ (t >>> 7), t | 61)) >>> 0;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// === Rare "shiny" variants =================================================
// A small fraction of biome flora, trees and wild animals spawn as a rare
// yellow-tinted ("shiny") version. Harvesting / catching one pays a 10× money
// bonus plus a memory (app.js _bankDiscovery → save.memories), all with a
// fanfare popup.
// Cave monsters go shiny too — an ELITE: the same gold sheen and sparkle, with
// double HP and double damage (combat.js › ELITE_MUL). Killing one banks a
// memory the first time per kind and a relic-biased treasure roll
// every time after (app.js › resolveDefeat). The surface slime, the tutorial
// foe, never does.
// Spawn rates per category. Tuned per the design: flora + trees 0.25%, animals
// and monsters 5%.
// `rock` is the GLINT ROCK (interactables.js isGlintRock): one plain rock in
// twenty, the same rocks for every player off the rock's id. It wears no gold
// sheen and pays no 10× bonus — it catches the light for a moment every
// 10-60 s (glintRockPhase) and is GUARANTEED one find on top of its stones
// (glintRockFind), rolled off the plain rock's own rarity ladder.
// `nest` is the NEST BUSH (items.js isNestBush): one shrub in twenty, off the
// bush's id, that wiggles every 10-30 s (nestBushPhase) and hides a BABY PET
// (items.js BABY_KINDS) — found once, when the bush is chopped. The same
// hash as the shiny flora roll, so every shiny bush is a nest bush too.
const SHINY_RATE = { flora: 0.0025, tree: 0.0025, animal: 0.05, monster: 0.05, fish: 0.05, rock: 0.05, nest: 0.05 };

// ── A thing's own BEAT: a brief show once every so-many seconds ─────────────
// The glint rock (interactables.js glintRockPhase) and the nest bush (items.js
// nestBushPhase) each catch the eye for a moment on a period of their own —
// one beat per id, so a field of them never moves in unison. A beat is
// `{ salt, minMs, maxMs, showMs }`: the period is hashed from the id and salt
// into [minMs, maxMs]; the show lasts showMs once per period, offset by a
// second hash so two things with equal periods still start apart. Wall-clock
// ms in, so every player sees the same one move at the same moment.
// beatPhase returns the show's progress 0..1 while it shows, else -1.
function beatPeriodMs(id, beat) {
  const h = fnv1a(String(id) + '#' + beat.salt) / 4294967296;
  return beat.minMs + h * (beat.maxMs - beat.minMs);
}
function beatPhase(id, nowMs, beat, revealStartedMs) {
  // The orb starts this same cue now, then leaves the natural beat unchanged.
  const elapsed = nowMs - revealStartedMs;
  if (revealStartedMs != null && elapsed >= 0 && elapsed < beat.showMs) return elapsed / beat.showMs;
  const period = beatPeriodMs(id, beat);
  const offset = fnv1a(String(id) + '#' + beat.salt + 'phase') % Math.floor(period);
  const t = (((nowMs + offset) % period) + period) % period;
  return t < beat.showMs ? t / beat.showMs : -1;
}
// ── How long a message on the MAP may be ────────────────────────────────────
// A flash is a toast drawn over the world, on a phone, usually while the
// player is mid-action and looking at the cell they just tapped — not a
// dialog they have chosen to read. Past about thirty characters it stops
// being a glance and starts covering the thing it is describing.
//
// So: THIRTY CHARACTERS, and the budget is the whole rendered line including
// any name or number interpolated into it. That is a real constraint on what
// a flash can say, and the answer when a line does not fit is to cut the
// sentence down — not to wrap it. Anything that genuinely needs more room is
// a MODAL (showMessageModal / showOfferModal), where the player has stopped
// to read: the consumable dialogs run to two clauses for exactly that reason.
//
// Enforced by test/node/copy_voice.test.js, which measures the static flash
// literals, the terrain table and the till refusals against this number.
const MAP_MSG_MAX = 30;

// Deterministic [0,1) hash off a stable id string (FNV-1a). Returns the SAME
// value for the same id every time, so a flora/tree's shiny status survives
// reloads + tile re-rasterise WITHOUT storing anything on the object or save.
// Salted with '#shiny' so it never collides with other id-derived hashes
// (e.g. the wildplant sprite-variant hash in render.js).
function shinyHash01(id) {
  return fnv1a(String(id) + '#shiny') / 4294967296;
}
// True for the rare shiny variant of the entity identified by `id`.
function isShiny(id, rate) {
  if (id == null) return false;
  return shinyHash01(id) < rate;
}
// Is this WILD ANIMAL a shiny one? The rate plus the one exception: the
// surface slime never rolls shiny, because shiny is a promise of a payout
// (a 10× catch bonus and a memory) and a slime is an energy pest
// with nothing to catch. Both spawners read this rather than restating the
// `kind !== 'slime' && …` test — the tile's fauna roll and the guaranteed
// doorstep greeter (app.js) — so the exception can't hold in one and not the
// other. Cave monsters DO go shiny (they become elites) and use
// SHINY_RATE.monster directly; this is the animal ladder only.
function faunaShiny(kind, id) {
  if (kind === 'slime') return false;
  return isShiny(id, SHINY_RATE.animal);
}
// Warm yellow multiply-tint used for every shiny sprite (flora, tree, animal).
const SHINY_TINT = 0xffd23a;
// A Frost Powder's victim — icy blue-white over the creature sprite while it
// is chilled (Combat.isChilled, the `frozen` status row; render.js drawCreatures).
const FROZEN_TINT = 0x9ad8ff;

// Aura reach is measured from its centre; gameplay and the visible disc
// share this default unless the source declares a different radius.
function auraRadiusCells(aura) { return aura?.radiusCells ?? 1; }

// === Tree size tiers =========================================================
// Canopy size and growth stage come from stable record fields. Explicit size
// classes preserve their harvest rules while selecting the matching artwork.
// Both timber sheets have authored sprout, young and mature frames. Keep one
// scale per species so smaller trees use smaller artwork, not shrunken adults.
// Mature crowns retain their previous largest-canopy dimensions. The one
// exception is the smallest tree (art frame 1, the sapling/sprout): its
// authored art is a few pixels across, so it is drawn TREE_SAPLING_SCALE_MUL
// larger to stay readable — the frame-1 art is still its own, never a
// shrunken adult.
const TREE_ART_SCALE = { maple: 0.85 * 1.55 * 0.90 * 0.90, pine: 0.62 * 1.55 };
const TREE_SAPLING_SCALE_MUL = 1.5;
function treeUsesGrowthSheet(o) {
  return !o.size;
}
// A tree the PLAYER planted (an acorn) grows on the CLOCK, not off a static
// `variant`: sprout → young at the halfway mark → mature at the full window,
// which is the same one day a fruit-tree sapling takes to bear. One window,
// one ladder, and it comes back through treeGrowthStage so the frame render.js
// draws, the size class the axe gate reads and the wood the fell pays all move
// together — a sapling can't draw tiny and gate like a full canopy.
// One day (owner's call, Sep 2026 — was four): a sapling planted on a walk
// is grown by the next one. Every consumer derives from this number.
const PLANTED_TREE_GROW_MS = 1 * 24 * 60 * 60 * 1000;
function plantedTreeStage(plantedT, now) {
  const age = (now == null ? Date.now() : now) - (Number(plantedT) || 0);
  const f = age / PLANTED_TREE_GROW_MS;
  if (f >= 1) return 3;      // mature
  return f >= 0.5 ? 2 : 1;   // young / sprout
}
function treeGrowthStage(o) {
  if (o && o.planted_t) return plantedTreeStage(o.planted_t);
  const v = Math.round(Number(o && o.variant));
  // Frames 0 and 4 are stumps — clamp to the live 1..3 range (default 2/young).
  return Number.isFinite(v) ? clamp(v, 1, 3) : 2;
}
// The stump a felled tree leaves: a frame of tree_stumps.png keyed by the
// look of the tree it was (render.js › RENDER_SPEC.tree_stump).
const TREE_STUMP_FRAME = { maple: 0, pine: 1, dead: 2 };
function treeStumpLook(o) {
  if (o && o._objectArt === 'dead_tree') return 'dead';
  return o && o.species === 'pine' ? 'pine' : 'maple';
}
function treeArtFrame(o) {
  if (o.size === 'bush' || o.size === 'small') return 1;
  if (o.size === 'medium') return 2;
  if (o.size === 'large') return 3;
  return treeGrowthStage(o);
}
function treeScale(o) {
  const base = TREE_ART_SCALE[o.species === 'pine' ? 'pine' : 'maple'];
  return treeArtFrame(o) === 1 ? base * TREE_SAPLING_SCALE_MUL : base;
}
// Canopy classes drive the axe gate and wood yield. Old bush-sized trees
// remain trees, rendered and harvested at the smallest canopy size.
function treeSizeClass(o) {
  if (o.size === 'bush')   return 'small';
  if (o.size === 'small')  return 'small';
  if (o.size === 'medium') return 'medium';
  if (o.size === 'large')  return 'full';
  // Size-less trees follow their authored growth stage. Explicit detected
  // canopy sizes above retain their existing harvest tier and yield.
  return (treeUsesGrowthSheet(o) && treeGrowthStage(o) < 3) ? 'small' : 'medium';
}
// Pine is softwood; all other ordinary tree records use the maple fallback.
function treeSpeciesTierShift(o) {
  return o.species === 'pine' ? -1 : +1;
}
function treeSpeciesName(o) {
  return o.species === 'pine' ? 'softwood' : 'hardwood';
}
// Axe tier required to fell a tree: Gold(4) for shiny, otherwise +1 axe tier
// per size class — small(Wood 1) → medium(Copper 2) →
// full(Iron 3) — shifted by species (softwood −1 / hardwood +1) and clamped
// to the 0–4 range (0 = bare hands). Wood is multiplied 4×/2×/1× off the SIZE
// class, so yield ignores the species shift.
function treeAxeReqTier(o) {
  if (isShiny(o.id, SHINY_RATE.tree)) return 4;
  const size = treeSizeClass(o);
  // +1 required axe tier for every step up in size class.
  const base = size === 'full' ? 3 : size === 'medium' ? 2 : size === 'small' ? 1 : 0;
  return clamp(base + treeSpeciesTierShift(o), 0, 4);
}
function treeWoodMul(o) {
  const size = treeSizeClass(o);
  // Small trees yield base (1×) wood; medium 2×, full (large) 4×.
  return size === 'full' ? 4 : size === 'medium' ? 2 : 1;
}

// === Shared look: fonts + palette ==========================================
// One home for the typefaces and colours the game draws with, so a new call
// site can't quietly invent a seventh gold or a second font stack. The
// DOM side mirrors these as CSS custom properties on :root (index.html) —
// keep the two in sync when either changes.
//
// Native system UI fonts keep small labels readable without a font download.
// Canvas cannot resolve CSS variables; keep this stack in sync with
// --font-ui in index.html, which owns DOM text.
const FONT_UI_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", Ubuntu, Cantarell, system-ui, Tahoma, "Liberation Sans", Arial, sans-serif';
// `spec` is everything before the family: 'bold 10px', '700 12px'.
const fontUI = (spec) => `${spec} ${FONT_UI_STACK}`;
// Phaser's font shorthand parser truncates comma-separated families. Supply
// explicit fields so canvas text keeps the same complete fallback stack as DOM.
function phaserFontUI(spec) {
  const parts = spec.trim().split(/\s+/);
  const fontSize = parts.pop();
  return { fontFamily: FONT_UI_STACK, fontSize, fontStyle: parts.join(' ') };
}


// Combine two packed-RGB tints channel-wise (each channel a 0..1 multiplier),
// so a dim/red state tint can stack on the player's own colour instead of
// replacing it. mulTint(0xffffff, c) === c; mulTint(a, undefined) === a.
function mulTint(a, b) {
  if (b == null) return a;
  const ch = (sh) => Math.round((((a >> sh) & 0xff) * ((b >> sh) & 0xff)) / 255) << sh;
  return ch(16) | ch(8) | ch(0);
}
// Packed 0xRRGGBB → CSS '#rrggbb', for the canvas overlays (road_overlay.js,
// building_overlay.js) that hand a Phaser-style int to a 2D context. One copy
// here rather than a local per file. `>>> 0` keeps a sign-bit int positive.
function cssOf(c) {
  return '#' + (c >>> 0).toString(16).padStart(6, '0');
}
// …and back: CSS '#rgb' / '#rrggbb' → packed 0xRRGGBB, or null for anything
// else. The inks and sampled colours that arrive as strings go through here
// to BiomeProfiles.mixHex and back out through cssOf.
function parseHex(css) {
  if (typeof css !== 'string' || css[0] !== '#') return null;
  let h = css.slice(1);
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (h.length !== 6) return null;
  const n = parseInt(h, 16);
  return Number.isNaN(n) ? null : n;
}
// Packed 0xRRGGBB + alpha → CSS 'rgba(r,g,b,a)'. `a` is printed as given.
function rgbaOf(c, a) {
  return `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
}
// Rec. 601 luminance of a packed colour, 0..1 — "how bright is this, to an eye".
function luminance(c) {
  return (0.299 * ((c >> 16) & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255)) / 255;
}

// PALETTE. Named roles, not shades — reach for the role that fits rather than
// adding a near-duplicate. The three secondary golds below are genuinely
// different roles; a trio of near-identical ones (within 8/255 of each other
// in a single channel) used to sit alongside them and now all read UI_GOLD.
const UI_GOLD       = '#ffe066';   // the game's gold: money, highlights, accents
const UI_GOLD_DEEP  = '#ffd23a';   // saturated gold — shiny tint + jackpot accents
const UI_GOLD_DARK  = '#c8a64a';   // dim gold — borders, rules, inactive accents
const UI_GOLD_PALE  = '#fff3b0';   // pale gold — the lit core of a highlight
const UI_GREEN      = '#a7ffb0';   // success / ready / energy gain
const UI_DANGER     = '#b71c1c';   // destructive action + error surfaces
const UI_DANGER_INK = '#ff8a7a';   // destructive action as TEXT on a dark ground
const UI_INK        = '#ffffff';   // default text on world/dark backgrounds
const UI_SHADOW     = '#000000';   // text stroke / drop shadow
// TWO ROLES CARRY MEANING (spec §UI COLOUR LANGUAGE):
//   blue-white = TREASURE & POWERUPS — anything the WORLD gives the player
//                (chest/treasure ceremonies, POI pads + halos, powerup grants)
//   gold       = PLAYER CONTROLS — anything the PLAYER drives (buttons, pads,
//                HUD chrome, money) — that's the UI_GOLD family above, and
//                UI_CONTROL below names the role so a control reads as a
//                control rather than as "the gold one".
// Keeping the two apart means a glance at a screen answers "is this something
// I press, or something I just won?" without reading a word of it.
const UI_TREASURE      = '#f4f8ff';   // near-white with a blue cast — treasure surfaces + frames
// STREET INK — the colour of a street coming back. Pale, warm stone: what a
// restored carriageway is MADE of, so the chips that fly off it, the sparks
// that ring it and the "137/200 m" counting the walk all read as the same
// material rather than as three unrelated effects.
//
// One constant, four readers — the counter (app.js), the stone chips and the
// spark ring (particles.js), and the DWELL PREVIEW (app.js
// STREET_PREVIEW_COLOR) that grows in while a stretch is being rebuilt — so
// the number, the debris under it and the glow that primes it can never end
// up different colours.
//
// Deliberately NOT in the blue treasure role: blue-white means "the world is
// GIVING you something", and restoring a street is the player doing
// something TO the world. The prize ceremony at the end of the ladder is the
// gift, and it still wears the treasure ink.
//
// The STREET LAMP a restored stretch carries is the one exception — see
// UI_LAMP_GLOW below, which is deliberately NOT this ink.
const UI_STREET_INK    = '#e8e2d6';   // restored street — its chips and its counter
// LAMP GLOW — the street lamp's own colour (road_overlay.js's baked stone,
// Lighting's `cobble` row), and deliberately NOT UI_STREET_INK above: the
// carriageway itself restores in pale warm stone, but a lamp is meant to
// read as ACTIVATED, the way a claimed cobble always did back when the
// mechanic was lit pebbles — so it keeps that old violet (what UI_TRAIL_LIT
// used to name) rather than take on the newer material colour the rest of a
// restored street wears. One constant, two readers, the roadOverlayWidthM
// discipline again: the baked stone and the light thrown over it can't drift
// apart.
const UI_LAMP_GLOW     = '#9a8cff';   // street lamp — its glass, its pool and its light
// LAMP GOLD — what a street lamp is MADE of, the twin of the glow above and
// the other half of the same object: the gilded ironwork (plinth, flare,
// column, crown and the mouldings between them) that reads as a made thing
// at noon, when the lightmap is near-white and the light itself shows
// nothing. A MATERIAL, in the sense UI_STREET_INK is one — deliberately not
// the UI_GOLD family above, which is the PLAYER-CONTROL role (buttons, HUD,
// money) and would say "press me" about a thing on the ground. Deeper and
// browner than those, too, because it is cast metal in daylight rather than
// an accent on a dark panel.
const UI_LAMP_GOLD     = '#d9a441';   // street lamp — its ironwork
const UI_CONTROL       = UI_GOLD;     // player controls: buttons, pads, HUD accents
const UI_DIALOG_BORDER = '#88764a'; // muted brass around dialog frames
const UI_CONTROL_DIM   = UI_GOLD_DARK;// control borders / rules / inactive controls

// Keep a CENTRED text object inside the canvas. A label placed at its raw
// screen x with origin 0.5 runs past the edge and gets sliced by the viewport
// mask — an out-of-reach tap near the right edge rendered as "Just out o", and
// long POI names were cut on every viewport size. Returns the clamped x.
// `textW` is the object's rendered width (tx.width AFTER setText), `canvasW`
// the game canvas width. A label wider than the canvas is centred instead:
// there is no x that fits it, and centring loses the same amount off each end.
function clampTextX(x, textW, canvasW, pad = 2) {
  const half = textW / 2;
  if (textW + pad * 2 >= canvasW) return canvasW / 2;
  return clamp(x, half + pad, canvasW - half - pad);
}

// ── Memoised array → Set lookups ────────────────────────────────────────
// The render loop asks "is this id in save.opened / save.chopped / save.picked
// / …?" for every object in view, on every frame, and used to answer by
// building a fresh Set from the array each time. Those arrays only ever grow —
// a long session opens hundreds of chests and chops hundreds of trees — so the
// cost was O(save size) allocation at 60 fps, getting steadily worse the longer
// someone played. drawObjects alone rebuilt six of them per frame.
//
// Every writer of these arrays either push()es onto it (the length changes) or
// assigns a whole new array (the identity changes); nothing rewrites an element
// in place at an unchanged length. That makes (identity, length) a sound cache
// key: the Set is rebuilt exactly when one of the two moves, and reused on
// every frame in between.
//
// The returned Set is SHARED between callers — treat it as read-only. Anything
// that needs to mutate should copy it (`new Set(setOf(arr))`).
const _EMPTY_SET = new Set();
const _setOfMemo = new WeakMap();
function setOf(arr) {
  if (!arr) return _EMPTY_SET;
  const hit = _setOfMemo.get(arr);
  if (hit && hit.len === arr.length) return hit.set;
  const set = new Set(arr);
  _setOfMemo.set(arr, { set, len: arr.length });
  return set;
}

// ── A tile's objects of one sort, derived once ───────────────────────────
// entry.objects filtered by `pred`, hung on the entry at entry[slot] and
// re-derived only when the objects array moves — the chunk index's own rebuild
// rule (WorldGen.chunkIndex): its identity, its length AND its last element,
// which every mutation the code makes moves (a push or splice moves the
// length, a filter() reassignment the identity, the trailer's
// splice-then-push the tail). For per-step questions that only ever want a
// handful of kinds out of a tile's tens of thousands of objects — the
// turrets, the starter crates, the lights drawObjects offers past its cull —
// so the step walks the handful, not the tile. The predicate must read only
// what cannot change in place (an object's kind, its id); state that can
// (opened, restored) is for the caller to test on the short list. The list
// lives at entry[slot] so WorldGen.forEachItemInBox(entry, slot, …) can index
// it like any tile array; a fresh array on each derivation re-lays that index
// too. A rebuilt entry starts with neither and derives on first ask.
const _NO_OBJECTS = Object.freeze([]);
function derivedObjects(entry, slot, pred) {
  const arr = entry && entry.objects;
  if (!arr || !arr.length) return _NO_OBJECTS;
  const last = arr[arr.length - 1];
  const metaKey = slot + 'Of';
  const d = entry[metaKey];
  if (!d || d.arr !== arr || d.n !== arr.length || d.last !== last) {
    entry[metaKey] = { arr, n: arr.length, last };
    entry[slot] = arr.filter(pred);
  }
  return entry[slot];
}

// ── Building roof scale ──────────────────────────────────────────────────
// ONE RULE FOR EVERY BUILDING: draw at your own FOOTPRINT, clamped to the range
// your role is allowed. sqrt(area) is the footprint's side in metres and /cellM
// turns it into cells, so `fit` is the size at which the art exactly covers the
// polygon it stands on.
//
// THE RANGE IS IN DRAWN CELLS, NOT IN SPRITE SCALE, and that is the whole point
// of this table. A scale is meaningless on its own: it means one size on the
// 72px house frame and quite another on the 214px fort PNG. Houses and forts
// used to be two separate expressions for that reason — houses clamped a scale
// DOWN from 0.6, forts clamped one UP from 0.28 — and the shared 0.6 the
// residential roles were said to "share so they look like neighbours from one
// village" did no such thing: at 0.6 the blacksmith drew 1.35 cells wide, the
// trader 1.43, the wreck and the wizard 1.50, the shop 1.99 and the trailer
// 2.02. The village was sized by whatever width each artist had chosen for
// their PNG. Worse, a wreck (80px) and the house it restores into (72px) drew
// at different widths, so REPAIRING a building shrank it by 10%.
//
// In cells all of that disappears: a role names the size it draws at, every
// frame reaches it, and the two roles differ only in the numbers on their row.
//
// FORTS GROW, HOUSES DON'T — now visible as the shape of a range rather than as
// two different formulas. A house's range is a sliver (1.2–1.35) because the
// sprite is one dwelling and a footprint can only ever pull it slightly under
// its natural size. A fort's footprint has no fixed size at all: buildingTier
// gives BUILDING_MED to anything over 350 m², and enforceBuildingDistribution
// promotes a tile's largest polygons into that band behind the single castle,
// so a re-tiered civic block can be 5000 m² (10 cells across) or 20000 m² (20).
// Pinned at one size those drew the same roof as a 19 m fort and the footprint
// read as a field of bare brick with a toy building parked in the middle.
//
// `def` is what a building with NO footprint draws at — a sandbox house. It
// sits at the top of the house range and the bottom of the fort range because
// that is where each role's real buildings cluster. (Home draws no sprite at
// all: it is the player's house, drawn from its footprint by the building
// overlay — building_overlay.js drawHome — so it has no row here.)
//
// The fort cap has come down twice: ~7 cells read as oversized against an
// 11-cell viewport rather than as a landmark you could see around, then ~4.3
// still read ~25% too big. The game runs pixelArt:true, so growing the art
// stays crisp rather than blurring.
const BUILDING_ART = {
  // fitMul — how much of its own footprint the role fills. Forts keep a small
  //          brick margin inside theirs; exact fill read ~25% too big.
  // min/def/max — drawn width in CELLS (a cell is CELL_M = 7 m).
  house:   { fitMul: 1,   min: 1.2,   def: 1.35,  max: 1.35 },
  fort:    { fitMul: 0.8, min: 1.87,  def: 1.87,  max: 3.48 },
  // A restored TURRET (houses.js BUILD_OPTIONS) wears the castle tower sheet,
  // a one-cell-wide column drawn at the castle rim's own size whatever its
  // lot: the castle tower row in render.js RENDER_SPEC is scale 1.
  turret:  { fitMul: 1,   min: 1,     def: 1,     max: 1 },
};
// The residential 1.35 is the width the plain house has always drawn at
// (72px × 0.6 ÷ 32), so the commonest building on the map is unmoved and the
// odd ones out come to meet it. The floor of 1.2 keeps a sub-cell polygon from
// shrinking a dwelling into yard clutter, and pairs with the 2-cell footprint
// bias in worldgen's assignBuildingFootprints (FOOT_HOUSE_MIN) so the floored
// roof has a pad to stand on. The fort's 1.87 and 3.48 are its previous 0.28
// and 0.52 on the 214px frame, in cells — the curve is unchanged.
// The row for a building ROLE (Houses.displayRole: 'fort', 'turret', or any
// of the residential roles, which share the house row).
function buildingArt(role) { return BUILDING_ART[role] || BUILDING_ART.house; }
// Sprite scale that draws `cells` cells wide from a frame `frameW` px wide.
// An unmeasurable frame can't be sized at all — but render.js has already
// hidden that sprite (the texture check in RENDER_SPEC), so the number only
// has to be finite and to agree with buildingBaseScale below, which the
// shadow pass divides by.
function buildingCellsToScale(cells, frameW, cellPx) {
  if (!(frameW > 0) || !(cellPx > 0)) return 1;
  return (cells * cellPx) / frameW;
}
// What this role draws at with no footprint to go on.
function buildingBaseScale(frameW, role, cellPx) {
  return buildingCellsToScale(buildingArt(role).def, frameW, cellPx);
}
function houseArtScale(area, frameW, role, cellM, cellPx) {
  const a = buildingArt(role);
  const cells = (area > 0 && cellM > 0)
    ? clamp(a.fitMul * (Math.sqrt(area) / cellM), a.min, a.max)
    : a.def;
  return buildingCellsToScale(cells, frameW, cellPx);
}

// ── GPS SPEED — one lane, three readers ───────────────────────────────────
// What a RELIABLE leg of the player's real GPS track looks like, and how fast
// it went. Read by the egg's hatch walk (egg_hatch.js — only a walked leg
// counts), by the PASSENGER GATE below (a sustained ride switches rewards
// and foes off) and by the Comet Ring's pace (comet_ring.js gpsPace reads
// the gate state's last sample). Raw WGS84 fixes only, never playerM or the
// stick: a stick walk away from the fix, the walk home after it and a
// catch-up chase are not the player moving.
//   GPS_MAX_WALK_MPS  4.5 m/s ≈ 16 km/h: a brisk run. Above it the player is
//                     riding something (Niantic's speed lock sits about here).
//   GPS_MAX_ACCURACY_M / GPS_MAX_GAP_MS: a fix blurrier than this, or a gap
//                     longer, breaks the leg — no speed can be read across it.
const GPS_MAX_WALK_MPS = 4.5;
const GPS_MAX_ACCURACY_M = 35;
const GPS_MAX_GAP_MS = 30000;
// Great-circle metres between two { lat, lon } points.
function gpsDistanceM(a, b) {
  const rad = Math.PI / 180;
  const lat = (b.lat - a.lat) * rad;
  const lon = (b.lon - a.lon) * rad;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(lon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
// Is this fix one a leg can be read from? { lat, lon, accuracy, timestamp }.
function gpsFixReliable(fix, now = Date.now()) {
  return !!fix && Number.isFinite(fix.lat) && Math.abs(fix.lat) <= 90 &&
    Number.isFinite(fix.lon) && Math.abs(fix.lon) <= 180 &&
    Number.isFinite(fix.accuracy) && fix.accuracy >= 0 && fix.accuracy <= GPS_MAX_ACCURACY_M &&
    Number.isFinite(fix.timestamp) && now - fix.timestamp <= GPS_MAX_GAP_MS && fix.timestamp <= now + 1000;
}
// The speed of the leg prev → fix in m/s, or null when no speed can be read
// (no earlier fix, time not moving forward, or a gap past GPS_MAX_GAP_MS).
function gpsLegMps(prev, fix) {
  if (!prev || !fix) return null;
  const dt = fix.timestamp - prev.timestamp;
  if (!(dt > 0) || dt > GPS_MAX_GAP_MS) return null;
  return gpsDistanceM(prev, fix) / (dt / 1000);
}
// THE PASSENGER GATE (safety, owner Sep 2026). While the player's real track
// runs faster than GPS_MAX_WALK_MPS, SUSTAINED — fast samples spanning
// SPEED_GATE_TRIP_MS — they are riding, not walking: no street restores, no
// trail metres, no pickups and no taps, and nothing hostile notices them (the
// scene's isTooFast, ORed into isUnnoticed). Slow samples spanning
// SPEED_GATE_CLEAR_MS clear it. A sample is the device's own `speed` when it
// reports one (coords.speed), else the leg from the last reliable fix; an
// unreliable fix neither trips nor clears. No fix for SPEED_GATE_STALE_MS
// clears it (the phone stopped reporting: nothing left to judge by).
// The last sample read is kept on the state (`mps`, at `mpsAt`, the fix's
// own clock) for the other readers of the lane; `lastT` is when the last
// reliable fix was judged, on the caller's clock.
// Pure: state in, state out — the scene keeps it (never the save).
const SPEED_GATE_TRIP_MS = 8000;
const SPEED_GATE_CLEAR_MS = 20000;
const SPEED_GATE_STALE_MS = 120000;
function speedGateStep(state, fix, now = Date.now()) {
  const s = state ? { ...state } : { last: null, fastSince: null, slowSince: null, tooFast: false, lastT: null };
  if (s.tooFast && s.lastT != null && now - s.lastT > SPEED_GATE_STALE_MS) {
    s.tooFast = false; s.fastSince = null; s.slowSince = null;
  }
  if (!gpsFixReliable(fix, now)) return s;
  const own = Number.isFinite(fix.speed) && fix.speed >= 0 ? fix.speed : null;
  const mps = own != null ? own : gpsLegMps(s.last, fix);
  s.last = { lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy, timestamp: fix.timestamp };
  s.lastT = now;
  if (mps == null) return s;
  const t = fix.timestamp;
  s.mps = mps; s.mpsAt = t;
  if (mps > GPS_MAX_WALK_MPS) {
    s.slowSince = null;
    if (s.fastSince == null) s.fastSince = t;
    if (!s.tooFast && t - s.fastSince >= SPEED_GATE_TRIP_MS) s.tooFast = true;
  } else {
    s.fastSince = null;
    if (s.slowSince == null) s.slowSince = t;
    if (s.tooFast && t - s.slowSince >= SPEED_GATE_CLEAR_MS) s.tooFast = false;
  }
  return s;
}

// Match the authored RA building shader for procedural masonry as well.
function rogueBuildingColor(rgb) {
  const channels=[(rgb>>16)&255,(rgb>>8)&255,rgb&255];
  const value=channels[0]*.299+channels[1]*.587+channels[2]*.114;
  const earth=[.49*255,.50*255,.38*255];
  const c=channels.map((v,i)=>Math.round((((value*.38+v*.62)-127.5)*.88+127.5)*.86+earth[i]*.14));
  return (c[0]<<16)|(c[1]<<8)|c[2];
}
// Background masonry keeps its lightness and condition, with quieter colour.
function buildingBackgroundColor(rgb) {
  if(typeof RogueObjects!=='undefined'&&RogueObjects.enabled)return rogueBuildingColor(rgb);
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  const gray = r * 0.2126 + g * 0.7152 + b * 0.0722;
  return (Math.round(r * 0.7 + gray * 0.3) << 16)
    | (Math.round(g * 0.7 + gray * 0.3) << 8) | Math.round(b * 0.7 + gray * 0.3);
}
const _buildingBackgroundMaterials = new WeakMap(), _rogueBuildingBackgroundMaterials = new WeakMap();
function buildingBackgroundMaterial(material) {
  const cache=typeof RogueObjects!=='undefined'&&RogueObjects.enabled?_rogueBuildingBackgroundMaterials:_buildingBackgroundMaterials;
  if (cache.has(material)) return cache.get(material);
  const palette = colours => Object.fromEntries(Object.entries(colours)
    .map(([key, colour]) => [key, buildingBackgroundColor(colour)]));
  const background = { ...material, floor: buildingBackgroundColor(material.floor),
    stone: palette(material.stone), wood: palette(material.wood) };
  cache.set(material, background);
  return background;
}

// === Shared traversal, hazard & geometry primitives =========================
function gridBFS(seeds, expand, opts = {}) {
  const maxVisited = typeof opts === 'number' ? opts : (opts.maxVisited ?? Infinity);
  const keyOf = opts.key || null, startDist = opts.startDist ?? 0;
  const seen = opts.seen || new Map(), isMask = ArrayBuffer.isView(seen), queue = [], dists = isMask ? [] : null;
  const add = (node, d) => {
    if (queue.length >= maxVisited) return false;
    const k = keyOf ? keyOf(node) : node;
    if (isMask ? seen[k] : seen.has(k)) return false;
    if (isMask) { seen[k] = 1; dists.push(d); } else seen.set(k, d);
    queue.push(node); return true;
  };
  for (const seed of seeds) add(seed, startDist);
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head], d = isMask ? dists[head] : seen.get(keyOf ? keyOf(node) : node);
    expand(node, d, next => add(next, d + 1));
  }
  return { queue, dist: seen };
}
function sweepSegmentSteps(x0, y0, x1, y1, stepM, fn, { includeStart = false, includeEnd = true } = {}) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / stepM));
  for (let i = includeStart ? 0 : 1, to = includeEnd ? steps : steps - 1; i <= to; i++) {
    if (fn(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps, i, steps) === false) return false;
  }
  return true;
}
function playerFeetWorldM(scene) {
  return { x: scene.startWorldM.x + scene.playerM.x, y: scene.startWorldM.y + scene.playerM.y + (scene.feetOffsetM || 0) };
}
function applyEnvironmentalDamage(scene, raw, { fire = false, checkImmune = false, direct = false, now } = {}) {
  const save = scene.save;
  if (checkImmune && typeof Conditions !== 'undefined' && Conditions.damageImmune?.(save, now)) return 0;
  let damage = fire === 'only' ? Conditions.fireDamage(save, raw, now)
    : direct ? raw : (now === undefined ? Combat.incomingDamage(save, raw) : Combat.incomingDamage(save, raw, 1, now));
  if (fire === true) damage = Conditions.fireDamage(save, damage, now);
  const lost = damage > 0 ? scene._losePlayerEnergy(damage, { closeShop: true }) : 0;
  if (lost > 0) scene._popEnergy?.(-lost);
  return lost;
}
function makeBoundedCache(maxSize = 96) {
  const map = new Map();
  return {
    has: k => map.has(k), get: k => map.get(k), clear: () => map.clear(), get size() { return map.size; },
    set(k, v) { if (!map.has(k) && map.size >= maxSize) map.delete(map.keys().next().value); map.set(k, v); return v; },
  };
}
function mergeTileSpawnOpts(entry, extra) {
  const base = entry?._spawnOpts;
  if (!base) return null;
  return { ...base, spawnWhy: entry.spawnWhy || base.spawnWhy, gameplayTiers: entry.gameplayTiers || base.gameplayTiers,
    roadMask: entry.roadMask || base.roadMask, roadClass: entry.roadClass || base.roadClass, ...extra };
}
function isHazardCellFree(scene, entry, cell, { cls = 'hazard', ignoreOwnSeat = false, ignoreOccupied = false, checkProps = null, checkCharacters = false } = {}) {
  const W = WorldGen;
  if (!entry?._spawnOpts) return false;
  let extra = ignoreOccupied ? { occupied: null } : null;
  if (!extra && ignoreOwnSeat && entry._spawnOpts.occupied) {
    const occ = entry._spawnOpts.occupied, own = cell.iy * entry.cellsPerEdge + cell.ix;
    extra = { occupied: { has: i => i !== own && occ.has(i) } };
  }
  if (!W.isSpawnCell(entry.grid, entry.cellsPerEdge, entry.cellsPerEdge, cell.ix, cell.iy, mergeTileSpawnOpts(entry, extra), cls)) return false;
  if (W.privateVetoAt(cell.tx, cell.ty, cell.ix, cell.iy)) return false;
  const sameCell = o => { const at = scene.cellAt(o.x, o.y); return at.cellIX === cell.cellIX && at.cellIY === cell.cellIY; };
  if (checkProps) {
    const centre = absCellCenterMeters(scene, cell.cellIX, cell.cellIY), half = scene.cellM / 2;
    let blocked = false;
    for (const prop of checkProps) {
      if (typeof W.forEachItemInBox === 'function') {
        W.forEachItemInBox(entry, prop, centre.x - half, centre.y - half, centre.x + half, centre.y + half, o => {
          if (!blocked && Math.abs(o.x - centre.x) <= half + 1e-9 && Math.abs(o.y - centre.y) <= half + 1e-9 && sameCell(o)) blocked = true;
        });
      } else if ((entry[prop] || []).some(sameCell)) blocked = true;
      if (blocked) return false;
    }
  }
  return !checkCharacters || !(entry.creatures || []).some(c => !c._spent && !c._surfaceInactive && sameCell(c));
}
function depthMapState(scene, slot, init) {
  const map = scene[slot] ||= new Map(), depth = scene.depth || 0;
  if (!map.has(depth)) map.set(depth, init(depth));
  return map.get(depth);
}
function retainHazardsNear(scene, list, px, py, radiusM, onEvict) {
  return list.filter(h => {
    const keep = Math.hypot(h.x - px, h.y - py) <= radiusM && scene.cellAt(h.x, h.y).loaded;
    if (!keep && onEvict) onEvict(h);
    return keep;
  });
}
function clipPolygonHalfPlane(poly, evalDist, keys, eps = 1e-8) {
  const out = [], n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], da = evalDist(a), db = evalDist(b);
    if (da >= -eps) out.push(a);
    if ((da < -eps && db > eps) || (da > eps && db < -eps)) {
      const t = da / (da - db), p = {};
      for (let k = 0; k < keys.length; k++) { const key = keys[k]; if (a[key] !== undefined) p[key] = a[key] + (b[key] - a[key]) * t; }
      out.push(p);
    }
  }
  return out;
}
function clipPolygonAxis(poly, axis, bound, side, keys, eps = 1e-8) {
  return clipPolygonHalfPlane(poly, p => (p[axis] - bound) * side, keys, eps);
}
function splitPolygonAxis(poly, axis, period, keys, eps = 1e-8) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < poly.length; i++) { const v = poly[i][axis]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const out = [], start = Math.floor(lo / period), end = Math.floor((hi - eps) / period);
  for (let tile = start; tile <= Math.max(start, end); tile++) {
    const piece = clipPolygonAxis(clipPolygonAxis(poly, axis, tile * period, 1, keys, eps), axis, (tile + 1) * period, -1, keys, eps);
    if (piece.length >= 3) out.push(tile ? piece.map(p => ({ ...p, [axis]: p[axis] - tile * period })) : piece);
  }
  return out;
}
