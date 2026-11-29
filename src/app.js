// Dragon Hood — gameplay layer on top of MVT-driven world.
// - Mobile-sized Phaser canvas (390x844). VIEW_CELLS-wide viewport of CELL_M (7 m) cells.
// - Real GPS (Geolocation API) if available + permitted; WASD fallback.
// - Tap player to lock/unlock GPS snap.
// - Random creatures spawn in grass/farmland cells (seeded per tile).
// - Tap creature → catch (added to farm). Tap ground with seed selected → plant.
// - Inventory bottom bar shows starter items; tap to select.

// Home — 3586 Athalmer Rd, Kelowna BC. The default world origin and where the
// satextract DeepForest trees live.
const HOME_LON = -119.47870;
const HOME_LAT = 49.85438;
// Teleport presets — well-mapped suburban areas to showcase OSM features
// (trees, street furniture, etc.). Counts are mapped natural=tree nodes within
// ~300 m, measured against Overpass on 2026-05-29. Edit this table to add/
// remove destinations; index.html builds the menu from window.TELEPORT_PRESETS.
// A preset relocates the world origin (START_LON/LAT) on reload and disables
// GPS for the session so the player stays at the chosen spot.
const TELEPORT_PRESETS = {
  home:     { name: 'Home (Kelowna)',   lon: HOME_LON,    lat: HOME_LAT   },
  paloalto: { name: 'Palo Alto, CA',    lon: -122.1500,   lat: 37.4222    },
  seattle:  { name: 'Seattle (Ballard)',lon: -122.3840,   lat: 47.6680    },
  munich:   { name: 'Munich, Germany',  lon: 11.6100,     lat: 48.1520    },
};
// Active teleport override (set by the menu, persisted in localStorage). Read
// once at load so the entire projection initializes for the chosen latitude.
let _teleportOverride = null;
try {
  const raw = localStorage.getItem('terracart.teleport');
  if (raw) {
    const o = JSON.parse(raw);
    if (o && Number.isFinite(o.lon) && Number.isFinite(o.lat)) _teleportOverride = o;
  }
} catch { /* malformed override → ignore, fall back to home/GPS */ }
// Per-save FROZEN home origin. Set once from the first GPS fix on a brand-new
// save (see startGps), then used as the world projection origin forever — so
// each save is anchored at the player's real location instead of a hardcoded
// city. Read here at module load (before the scene builds the projection) so
// the whole world initialises at the saved home. initSaves() points SAVE_KEY
// at the active slot; loadSave() then reads that slot's data. A teleport
// override still wins (it's an explicit relocation).
let _saveHome = null;
try {
  if (typeof initSaves === 'function') initSaves();
  const _sv = (typeof loadSave === 'function') ? loadSave() : null;
  if (_sv && _sv.home && Number.isFinite(_sv.home.lat) && Number.isFinite(_sv.home.lon)) {
    _saveHome = _sv.home;
  }
} catch { /* no saved home → fall back to teleport / HOME */ }
const _reviewLocation = Geo.debugLocation();
const START_LON = _reviewLocation ? _reviewLocation.lon : _teleportOverride ? _teleportOverride.lon : (_saveHome ? _saveHome.lon : HOME_LON);
const START_LAT = _reviewLocation ? _reviewLocation.lat : _teleportOverride ? _teleportOverride.lat : (_saveHome ? _saveHome.lat : HOME_LAT);
// Expose the preset table + active override so index.html can build the menu.
if (typeof window !== 'undefined') {
  window.TELEPORT_PRESETS = TELEPORT_PRESETS;
  window.TELEPORT_ACTIVE = _teleportOverride;
}
const VIEW_CELLS = 11;
const CELL_PX = 32;
// How far above the restored stretch the street counter sits. Just over half a
// cell, so the number clears the carriageway it belongs to without floating
// off into the cell above it.
const STREET_COUNTER_LIFT_PX = Math.round(CELL_PX * 0.6);
// Road ceremonies carry the survivors' thanks; progress stays on the road counter.
const TRAIL_PRIZE_HEADER = 'Thank you for repairing the roads!';
// The line under a single-reward road ceremony's card: who gave it, in one
// sentence. The card a pick opens for the kept gift carries no line (owner,
// Oct 2026): its header already thanked the player.
const TRAIL_PRIZE_THANKS = 'Your neighbours thank you for repairing the road and hand you a gift.';
// The first repaired stretch introduces the work; neighbours arrive with the first prize.
const TRAIL_INTRO_TITLE = 'You Start Fixing The Roads';
// The tail of both "Without a tool" stories (_barehandWorkStory): the joke
// that carries the hint — a tool would be the easier way.
const BAREHAND_STORY_ASIDE = ' (but to be honest tools would be much less tiring!)';
const trailIntroBody = (playerClass) =>
  'They are the arteries of civilization.';
// …but not on the same beat as the repair. The first stretch to come back
// under a new player is a flash, a scatter of chips and a counter on the
// street itself, and a dialog opening over the top of that covers the very
// thing it is there to explain — the player reads "you start repairing the
// roads" having seen nothing happen. So the greeting waits this long and
// arrives to explain a moment the player has just watched. Long enough to
// outlast the repair's own beat (STREET_SHINE_MS, the blast's clock), short
// enough to still read as part of it.
const TRAIL_INTRO_DELAY_MS = 2000;
// …and not on the FIRST stretch either. One reach of street coming back is a
// single flash; a panel that says "You Start Fixing The Roads"
// over that one moment lands before the player has seen the repair as a
// thing they are doing. So the greeting waits until this much road is truly
// restored (Trail.restoredMetres — the road chip's own number, so the dialog
// and the chip agree on what has been repaired): one reach of street (five
// cells, 35 m, under the player's own feet) and a couple more cells along
// it, so the second flash is already in the player's eye — and still well
// short of the first prize (Trail.goalFor(0, …), 200 m or a runner's 100 m):
// the repair introduction must land before neighbours bring the first gift
// (trail.test.js pins both bounds). Tuned by
// feel (owner, Oct 2026): 60 m read as too long a wait, 40 m as too soon;
// it is not a milestone, only a beat past the first stretch.
const TRAIL_INTRO_MIN_M = 50;
// How long a stretch of street has to stay IN SIGHT — inside the lit reach,
// continuously — before it is rebuilt. Walking past a street at the edge of
// the bubble no longer harvests it in the frame it clips: the metres you bank
// are the ones you actually spent a moment beside. Leave the reach and the
// clock restarts from zero (Streets.createSight drops a key's whole history
// when it goes empty); the same reset covers the auto-walk home, which is the
// character moving itself and never the player looking.
const PATH_STONE_DWELL_MS = 3000;
// ONE ROAD AT A TIME: within each window this long, the restore sweep pays
// only the single way that restored the most (_oneRoadPay) — two parallel
// streets (or a street and its drawn pavement) come back together but pay as
// one. A dwell long, so a parallel way ripening a few frames behind its
// neighbour still falls in the same window.
const ONE_ROAD_WINDOW_MS = PATH_STONE_DWELL_MS;
// A RESTORATION'S BLAST (_blastAt): the flash a stretch coming back throws, in
// cells. Inherited at 2.5 from the old per-pebble flash — one stone lighting
// up — but a sweep restores a whole STRETCH and fires once for all of it, and
// at that radius the moment read as an explosion on a street the player was
// only walking along. Repairing a road is steady work, not a detonation: the
// flash is a nod, and the chips, the sparks and the setts pulling themselves
// back together carry the rest of it.
const BLAST_STONE_R_CELLS = 1.5;
// The white SHINE that ran down a stretch the instant it was rebuilt, in ms.
// Its OWN clock, not Lighting.BLAST_MS (900 — every OTHER blast in the
// game, a house included, still uses that default): a street repair reads as
// a slower, more deliberate "coming together" than a house's — this is the
// moment the player has been standing still for two seconds to earn, and a
// sub-second flash undersold it. _blastAt is handed this length explicitly
// (durationMs) at the one call site that uses it, so the lightmap flash runs
// on the street's own longer beat instead of borrowing the generic default.
// 2.4× the old 900 ms. It outlives the shine it was named for: with the run
// switched off (below) this is what the length of the moment now means.
const STREET_SHINE_MS = 2200;
// How bright that shine starts. Well under full white: opaque white at trunk
// road widths whited out the carriageway every time a sweep landed.
//
// SWITCHED OFF (Sep 2026), the twin of the dwell preview's own switch above:
// a white run over the new carriageway is the same glow arriving one beat
// LATER than the preview's, and between them the whole repair was announced
// in light rather than in stone. What is left is the material — the flash's
// nod, the chips, the sparks and the gather — so the moment reads as the
// street being put back rather than lit up.
// ZERO IS THE SWITCH, exactly as STREET_PREVIEW_ALPHA is: the ripen pass
// stops recording runs and the live pass stops walking them, so putting 0.4
// back is the whole of turning it on again. Nothing about the restoration
// itself is touched — the stretch comes back on the same beat, unshone.
const STREET_SHINE_ALPHA = 0;
// THE GATHER's sink: how many points to spread `_ripenStreets`'s stonegather
// burst across the LONGEST newly-restored piece (_streetSpreadPts), so the
// setts visibly pull together along the whole stretch rather than converging
// on one dot of it. Six reads as "the length", not "a row of six pebbles" —
// particles.js deals stonegather's own count round-robin across them, so
// raising this thins how many land on each point rather than adding more
// particles overall.
const GATHER_SPREAD_POINTS = 6;
// Restored streets use native Rogue lamp sprites. Site geometry and light
// anchors live in RoadOverlay; restoration and visit brightness stay in Streets.
// How faint the DWELL PREVIEW gets at its fullest — the ghost of the clean
// carriageway creeping in under the player while the dwell runs. It was well
// under half (0.55), because the preview is a promise, not the thing: at the
// instant it completes the restored canvas takes over at RESTORED_ALPHA (0.92)
// and the step up is what reads as "done".
//
// SWITCHED OFF (Sep 2026) to see the restoration without it: the glow ramping
// in ahead of the repair announced every stretch a second and a half before
// anything happened to it, so the blast — the moment the street actually
// comes back — landed on ground the eye had already been told about. (The
// shine that followed the blast is switched off too now, for the same reason
// one beat later; see STREET_SHINE_ALPHA above.)
// ZERO IS THE SWITCH: the whole preview hangs off this one number (the live
// pass skips the block, and its own gate would drop the runs anyway), so
// putting 0.55 back is the whole of turning it on again. The dwell itself is
// untouched — a stretch still ripens after PATH_STONE_DWELL_MS in sight; it
// just does it unannounced.
const STREET_PREVIEW_ALPHA = 0;
// The preview's COLOUR — the pale street ink (UI_STREET_INK), never the
// finished road's own near-black. A growing wash of RESTORED_ROAD_COLOR over
// the dilapidated band reads as a stain creeping in, not as work being primed:
// the same ink the counter and the chips are drawn in is what says "this is
// the restoration material arriving", so it's lit rather than darkened (the
// street lamp is deliberately NOT this ink — see UI_LAMP_GLOW in util.js).
// The shine that followed it (below, switched off now) was stroked in flat
// white for the same reason — nothing about the live pass should read as a
// shadow.
const STREET_PREVIEW_COLOR = parseInt(UI_STREET_INK.slice(1), 16);
// The counter pops at most this often. A wide reach walked along a street
// restores metres on nearly every frame, and a "137/200 m" re-drawn sixty
// times a second is a flicker rather than a readout. The ladder still banks
// every frame — only the toast waits.
// How far a street restore's blast and counter trail the restore itself —
// two loop steps at FPS_LIMIT, so the emitter and the toast's text texture
// land on neither the restore's frame nor the overlay repaint after it. See
// _afterRestoreBeat.
const RESTORE_FX_DELAY_MS = 70;
// Time spent scurrying around all four walls before the restoration pop.
const WRECK_GATHER_MS = 3000;
const STREET_COUNTER_MIN_MS = 1000;
// A BUILDING'S BLAST: how far past the footprint's own half-diagonal the flash
// reaches, in cells. Two, so the light clears the roof and the street either
// side of it — a restored house is the biggest thing the player has done all
// session and it should read from across the block.
const BLAST_HOUSE_PAD_CELLS = 2;
const WALK_M_S = 1.4;
// SLOW GOING: the most the body may cover per second while its feet are on a
// Burned Row's tar pit or iron stakes (see _bodyHold) — a little under the
// walk, so the body drops behind a walking fix and the catch-up ramp
// (FOLLOW_RAMP_M) brings it back once it is off the patch.
const SLOW_BODY_M_S = 1.2;
// A variant street's map line (StreetVariants row `flash`) repeats no more
// often than this per street kind, after its story has been told.
const STREET_FLASH_GAP_MS = 60000;
// TIRED WALK: how far the walk CYCLE's pace sags once energy drops below
// Lighting.LOW_ENERGY_FRAC (30%) — 1 = full frameRate at the threshold, and
// this is the FLOOR it eases toward at 0 energy (_playDirected). It reads
// Lighting.lowEnergyFrac(this) — the same 0..1 "how tired" weight the reach
// tint's alpha uses — so the animation drags in exact step with the red
// flush, never as two separate readings of the same bar. This does NOT touch
// WALK_M_S: the body still covers ground at its usual pace, only the legs
// visibly labour to do it.
const WALK_TIRED_SLOW_MUL = 0.5;
// Auto-walk catch-up ramp (see _followStep): metres of body-to-target gap that
// buy one extra × of walk pace. The body chases at (1 + dist / this) × walk,
// capped at DEBUG_SPEED_MUL, so a small gap is closed at a stroll and a big one
// at a run. It was one CELL (7 m) per ×, which put full speed 63 m out — most
// of GPS_SNAP_M, so an ordinary walking fix landing 20-30 m ahead was chased at
// half pace and the character spent the whole gap visibly behind the player.
// 4 m per × reaches the cap at 36 m instead, which is inside the range a real
// fix actually lands at. Not a cell multiple on purpose: this measures GPS lag,
// which has nothing to do with the grid.
const FOLLOW_RAMP_M = 4;
// DETOUR COMMITMENT (see _detourDir): once the body picks a side to walk round
// a wall, it keeps that side for as long as it keeps jogging, and this long
// after the last jog. Re-reading the side every frame made the body vibrate
// behind a one-cell rock: the first sidestep flips the target's lean. Long enough to see a half-cell jog through
// against the follow step pulling it back toward the line; short enough that
// the next wall along gets a fresh choice.
const DETOUR_COMMIT_MS = 1000;
// ─── The peek drag (see the PEEK DRAG block on the scene) ────────────────────
// Maximum with a carried telescope, in cells. Three cells is a
// little over half the 5.5-cell half-view: enough to see what the frame was
// cutting off without the character leaving the map, and far inside the loaded
// 3×3 tile neighbourhood every world pass scans.
const PEEK_MAX_CELLS = 3;
// Screen pixels a pointer must travel before it stops being a tap and becomes a
// drag. Below this a finger that rolled a little on the way down still taps the
// thing it landed on; above it nothing is tapped, however the drag ends.
const PEEK_DRAG_SLOP_PX = 8;
// Spring-back time constant once the finger lifts. An exponential ease, so this
// is the 1/e time rather than a duration — the camera is home (sub-pixel) in
// about 3× this.
const PEEK_RETURN_MS = 90;
// Camera-only zoom: start at the closest rack level (PINCH_VIEW_CELLS across),
// which is also where the new game's opening shot settles. Buttons and a
// pinch both select the resting view; a pinch keeps its zoom on release.
// The widest view remains VIEW_CELLS, so loading and gameplay ranges stay fixed.
const PINCH_VIEW_CELLS = 5;
const PINCH_MAX_ZOOM = VIEW_CELLS / PINCH_VIEW_CELLS;
// The resting view a game opens on: DEFAULT_VIEW_CELLS across — one level
// out from the closest (owner, Oct 2026: the closest, five across, is the
// room-sized view Home zooms to on its own, _tickHomeZoom).
const DEFAULT_VIEW_CELLS = 7;
const MAP_DEFAULT_ZOOM = VIEW_CELLS / DEFAULT_VIEW_CELLS;
// How a change of resting zoom gets there: eased (the peek's spring,
// _tickMapZoom) over ZOOM_STEP_MS for a +/− step and HOME_ZOOM_MS for Home's
// own zoom in and out — never a cut.
const ZOOM_STEP_MS = 320;
const HOME_ZOOM_MS = 480;
// Surface GPS gap (metres) past which a fix PLACES the body instead of being
// walked off. The body chases the GPS target at up to DEBUG_SPEED_MUL × walk
// pace (14 m/s), which comfortably keeps up with a real walk or a slow drive;
// anything beyond this is a vehicle trip or a backgrounded tab catching up —
// travel the player never made on foot, so walking it back would be a
// minutes-long trek across terrain they aren't on any more. 200 m is roughly
// 15 s of that chase, and about three screens of the 11-cell view.
// Underground is exempt: down there the body mines its way to the target no
// matter how far, and a snap would drop the player inside solid rock.
const GPS_SNAP_M = 200;
// After confusion the body walks itself back to the GPS at walking pace, with
// no catch-up ramp and no snap (_confusedRecover) — for at most this long
// after the condition ends. Walking pace never closes the gap on a player
// who is walking, so an open-ended recovery left the body off the GPS for good.
const CONFUSED_RECOVER_MS = 6000;
// The dialogs that pause the fight (_storyDialogOpen): modal_shell kinds, and
// the static index.html overlays that carry no kind.
const STORY_DIALOG_KINDS = new Set(['story', 'note', 'talk', 'memory', 'spirit']);
const STORY_DIALOG_IDS = new Set(['story', 'howto']);
// The SNAP's own cut — a placement past GPS_SNAP_M moves the body somewhere
// the player never walked, so it earns a transition rather than the world
// just resetting under them mid-frame: a small burst where they're standing,
// a fade to black, the placement itself hidden behind it, then a fade back in
// on the result. TELEPORT_FADE_OUT_MS + TELEPORT_FADE_IN_MS is the whole cut,
// 2000 ms — long enough to read as a trip rather than a flicker, short enough
// that it's over before the player wonders what happened. See _teleportCut.
const TELEPORT_FADE_OUT_MS = 700;
const TELEPORT_FADE_IN_MS = 1300;
// Backoff for re-fetching a 3x3 tile block that came back short (see
// _scheduleTileRetry). The floor clears WorldGen's own per-tile failure
// backoff (TILE_RETRY_MS, 3 s) so a retry isn't answered from it, and the cap
// keeps a genuinely offline session down to one attempt a minute rather than
// hammering a host that isn't answering.
// How long a neighbouring tile's build will wait for an idle moment before
// going ahead anyway (see _whenIdle). Long enough that a player actively
// walking and tapping keeps the thread, short enough that the ring is all in
// well before they could walk out of the centre tile.
// How many coins a POI coin burst spills is its DENSITY on its tile
// (loot.js potCoinsFor off POT_COINS_BY_DENSITY: a lone POI 30, one of 50 on
// the tile 3, one of 150+ a single coin). The scatter search widens until it
// can seat them (see _coinBurstInteract) — a burst that came back short was
// the search giving up, never the reward being small. Up to
// COIN_BURST_NEAR_PLAYER of them (a quarter of the burst at most, so a
// one-coin burst lands by the pot) land around the player's own feet
// (within COIN_BURST_NEAR_R cells), so a burst always puts coins in reach —
// whatever the ground around the pot itself is like.
const COIN_BURST_NEAR_PLAYER = 3;
// WHERE A COIN MAY LIE: where the SHARED SPAWN RULE says (WorldGen.isSpawnCell
// — walkable, off the road band, under nothing, and on residential ground only
// near a public anchor), on the player's SIDE of any major road (sameSideAs).
// A burst's SCATTER round the pot is a timed reward — an 'attractor' spawn
// (OPEN ground only: never by a house, a school or a major road's kerb); the
// few coins at the player's own feet are 'minor' (the player is already
// there). Both are per-player, so both read the live private-ground veto
// (WorldGen.privateVetoAt — fences, private areas; none when the fetch fails).
// SAFETY: a coin never lies on a road or in a yard (the strongest "run into the
// street" push the safety audit found), and it waits COIN_BURST_LIFE_MS.
// How long a burst's coins wait for you. No timed reward is shorter than ten
// minutes: nothing is worth hurrying across a street for.
const COIN_BURST_LIFE_MS = 10 * 60 * 1000;
const COIN_BURST_NEAR_R = 2;
// THE SHOWER (_rainOver): how many cells above the ground each rain burst
// starts, and the most bursts one soak scatters (the 20 m rainberry disc is
// ~26 cells; a bigger radius still stops here).
const RAIN_DROP_CELLS = 4;
const RAIN_MAX_POINTS = 32;
// THE SAFETY CARDS (_showSafetyCard): what each reminder says, and when it
// comes back. Kept here as data so the copy is one table. The opening
// (LAUNCH) message is NOT here: it IS the loading screen (index.html
// #bootload › #safety, owner, Sep 2026 — read while the wagon packs, and
// acknowledged by the Go to my location tap), so these are the two REMINDERS.
const SAFETY_RESUME_GAP_MS = 5 * 60 * 1000;   // back after 5+ minutes away
const SAFETY_DUSK_DAYLIGHT = 0.5;              // the sun on the horizon (Lighting.daylight)
const SAFETY_TICK_MS = 30000;                 // how often dusk is asked
const SAFETY_CARDS = {
  resume: { title: '⚠ LOOK UP',
    lines: ['Welcome back. Check your surroundings before you walk on.',
      'Out of reach? Use the stick — never the street.'] },
  dusk: { title: '⚠ IT IS GETTING DARK',
    lines: ['Stay on lit pavements and paths, and be seen.',
      'Out of reach? Use the stick — never the street.'] },
};
// Save fields written by the passes that run BEFORE a home is captured — the
// starter crate anchor, the guaranteed soil plot and the starter-home
// provision. Every one of them is DERIVED from the projection origin and is
// rebuilt from scratch at a new one, so none of them commits the save to the
// origin it was built at.
//
// They are cleared together by the capture path and skipped together by
// _worldPlaced(), off this one list, because the bug was exactly the two
// disagreeing: the 2-minute safety net freezes the crate anchor at the default
// origin, and _setStarterCratesAt places the trail, which carves the plot and
// provisions the home. Only starterCratesAt was treated as provisional, so the
// net's own side effects made _worldPlaced() true within a frame of it firing —
// and the very next GPS fix, the one the net had deliberately stayed armed for,
// was thrown away. A player whose first fix took over two minutes (a cold
// start indoors, a new install, a permission dialog left sitting) was anchored
// at the default map for good, with their crates, Home and objective arrow a
// city away and no warning under ORIGIN_STRANDED_M.
const PROVISIONAL_ORIGIN_KEYS = ['starterCratesAt', 'starterPlotAt', 'starterHome', 'starterPondAt'];
const W = 352, H = 844;   // 352 = VIEW_CELLS × CELL_PX → map view fills the canvas edge-to-edge with no horizontal padding

// ── Dev knobs on the URL ─────────────────────────────────────────────
// For A/B runs of the load profile (☰ › Load profile) on the phone that is
// actually slow — two runs of the same walk, one number changed:
//   ?fps=N     cap the game loop at N steps/s (0 = the display's own rate)
//   ?rscale=N  cap the canvas backing store at N× the logical grid
// Read once at load; a PWA launch carries no query, so neither can stick.
function urlNumParam(name) {
  if (typeof location === 'undefined') return null;
  const m = new RegExp('[?&]' + name + '=(-?[0-9.]+)').exec(location.search || '');
  return m ? Number(m[1]) : null;
}
// The loop's own cadence. Phaser steps at the display's refresh rate by
// default — 60 on most phones, 90 or 120 on many recent ones — and a GPS
// walker whose body takes most of a second to cross a cell has nothing that
// needs a step every 8 ms. Every pass in _updateTimed, the lightmap upload
// and the GPU's fill all scale with the step count, so this cap is the
// single biggest CPU/battery lever the game has. Phaser still takes a rAF
// every vsync and skips the step until the cap's interval has accumulated
// (TimeStep.stepLimitFPS in vendor/phaser.js), so `delta` stays honest and
// nothing time-based (tweens, anims, the peek spring) changes speed.
// Device preference: opt in before Phaser allocates its FX framebuffer pool.
const GRAPHICS_FX_ENABLED = (() => {
  try { return localStorage.getItem('terracart.graphicsFX') === '1'; }
  catch { return false; }
})();
const FPS_LIMIT_DEFAULT = 30;
const FPS_LIMIT = (() => { const v = urlNumParam('fps'); return v == null ? FPS_LIMIT_DEFAULT : Math.max(0, v); })();
// DOM/story backstops keep a wall-clock cadence when ?fps=0 follows a 90 or
// 120 Hz display. Counting steps made this four times more frequent at 120 Hz.
const HOUSEKEEPING_POLL_MS = 1000 / 3;
// The loop's cadence while a story dialog holds the world (_storyPause): foes
// stand still and the map sits dimmed behind the card, so a third of the
// steps draws the same picture. Sprite cycles and the light clock tick at
// 10 Hz anyway. The cap returns on the first step after the card closes.
const STORY_PAUSE_FPS = 10;
// THE STORY HOLD (_storyHeld): how long the player goes without a tap
// (walking does not count) before held story panels come up on their own.
const STORY_IDLE_MS = 3000;
// Phaser 3.87 drops its limiter's remainder and gates on smoothed deltas.
// Keep scheduling phase separate from elapsed simulation time so every
// display rate delivers the configured cadence without catch-up bursts.
function installFrameCadence(loop) {
  if (!loop.hasFpsLimit) return;       // ?fps=0 retains Phaser's uncapped loop
  const originalStep = loop.stepLimitFPS;
  const originalReset = loop.resetDelta;
  const baseInterval = loop._limitRate;
  let phase = 0, interval = baseInterval;
  loop.smoothStep = false;
  loop.resetDelta = function () {
    phase = 0;                         // boot, focus and resume discard old debt
    return originalReset.apply(this, arguments);
  };
  // Slow the cadence below the cap (never above it) while the map has nothing
  // to show at full rate; 0 or a rate past the cap restores the cap. Safe to
  // call from inside a step: the gate below restores this interval, not the
  // one it started with.
  loop.setStepFps = function (fps) {
    interval = fps > 0 ? Math.max(baseInterval, 1000 / fps) : baseInterval;
    this._limitRate = interval;
  };
  loop.stepLimitFPS = function (time) {
    phase += Math.max(0, time - this.lastTime);
    const due = phase + 1e-7 >= interval;
    if (due) phase = Math.max(0, phase - Math.floor((phase + 1e-7) / interval) * interval);
    this._limitRate = due ? 0 : Infinity;
    try { originalStep.call(this, time); }
    finally { this._limitRate = interval; }
  };
}
if (typeof window !== 'undefined') window.__renderScaleCap = urlNumParam('rscale');

// ── Canvas resolution ─────────────────────────────────────────────────
// W × H is the LOGICAL grid — the coordinate system every other line in this
// codebase thinks in. It is NOT the canvas's pixel count.
//
// The backing store and camera use the same scale, capped at 2 game pixels
// per logical pixel. Full DPR-3 rendering allocated 1179×2826 on a 393px
// phone, including the offscreen part of the logical box. The cap reduces
// that to 704×1688 (64% fewer pixels) and bounds render targets on resize.
// CSS still lays out the same game grid; pointer coordinates divide by the
// camera scale. High-DPR phones trade some geometric sharpness for memory.
const RENDER_SCALE_MAX = 2;
// Never below 1 — a viewport narrower than 352 CSS px still gets the full
// logical grid rather than a canvas coarser than the one it replaced.
function renderScale() {
  const css = window.__gameCssScale || 1;      // published by index.html fitGame
  const dpr = window.devicePixelRatio || 1;
  // ?rscale=N (see urlNumParam) lowers the cap for one run — the A/B that
  // tells GPU fill from main-thread cost, which no JS timer can measure.
  // Software Canvas rotation is CPU-bound at high DPR. Keep its backing
  // store at the logical pixel-art grid; WebGL retains the 2× budget. The
  // explicit query override remains available for controlled A/B profiles.
  const defaultCap = window.__canvasRenderer ? 1 : RENDER_SCALE_MAX;
  const cap = window.__renderScaleCap > 0 ? clamp(window.__renderScaleCap, 1, RENDER_SCALE_MAX) : defaultCap;
  return clamp(css * dpr, 1, cap);
}
// Live value: read by the pointer conversion below and re-applied on resize.
// A `let` because devicePixelRatio changes when a window moves between
// monitors and fitGame's scale changes on every resize and rotation.
let RENDER_SCALE = renderScale();
// Point a camera at the logical grid. Origin (0,0) makes Phaser's camera
// matrix a PURE scale — with the default 0.5 origin the same result needs a
// compensating scroll of (W/2)(1-zoom), a second number to keep in sync for no
// gain. Scroll stays 0, so logical (x, y) is device (x·RENDER_SCALE, ···).
function applyRenderScale(cam) {
  cam.originX = 0;
  cam.originY = 0;
  cam.setScroll(0, 0).setZoom(RENDER_SCALE);
}
// The dialog frame (STORY_MODAL_GROW_PX, the scene-art ART_* constants) and
// the MODAL_KINDS table live in modal_shell.js with the shell that reads them.

// ── Toast style ────────────────────────────────────────────────────────────
// One dark chip for every in-world message, and one type size. The old code
// had #000a, #000c and rgba(0,0,0,.6) for what was meant to be the same chip,
// and 12 / 16 / 22 / 26px picked independently per call site.
//
// The bold tiers all read 10px, and that is the size that has always shown:
// their rows once said 13 / 11 / 16 / 22 / 26px, but a Phaser `font:` string
// carrying a comma-separated family is cut at the first comma, the canvas
// rejects the broken shorthand and falls back to its own 10px, so those numbers
// never rendered. phaserFontUI() now passes the size through, and the first
// time it did the 22 and 26px toasts covered the map. The tiers differ by
// chip, stroke, padding and motion, not by type size; raise a size here only
// after looking at it on a phone.
//
// The four tiers are the distinctions worth keeping:
//   note    — "that didn't work", small status. Lands where the player TAPPED
//             so it stays attached to the thing they touched. No pop: a status
//             message that animates in reads as more important than it is.
//             The only tier with NO chip (bg: null) — it sits ON the map at
//             the tapped cell, and a dark box there hides the thing the
//             message is about. A drop shadow lifts it off the ground instead.
//   sub     — a second line under a fanfare. Fades rather than pops so it
//             doesn't compete with the headline it belongs to.
//   gain    — "you got something". Centred, pops in, can carry an icon.
//   fanfare — jackpot / shiny. Widest chip, keeps its own chip colour, overshoots
//             and settles, and stacks ABOVE a gain (hence the depth gap).
//   cell    — a NUMBER ON THE CELL it belongs to: "+N⚡" / "−N⚡" on the tilled
//             plot, the felled tree or the player's own cell for a rest tick
//             or a slime's leech (_popEnergy), "+1" on the cell a coin was
//             picked from (_popCellNumber). No chip, like a note, because it
//             sits on the map over the very thing it is about; but it is bold,
//             STROKED and drop-shadowed, because that thing can be any ground
//             at all (a road, a snowfield, a lit plot) and the number has to
//             read against every one of them. Short and quick: a job pays one,
//             a rest ticks one a second, and they must not pile up.
//   status  — THE WORD a status pops over the player's head as it LANDS
//             ("Blinded", "Poison", "Speed": _flashPlayerStatus, from
//             _announceStatuses). A chip in the row's own ink and background
//             (the status-row chip's colours), bigger, slower and longer than
//             a cell number, because a touch that blinds also dims the light
//             and pops a "-N" in the same instant, and a 10px word that lived
//             a second under both went unseen. Stacks above the number.
//   damage  — the "-N" over a foe as a hit lands (_popDamageNumber). The cell
//             tier's dress at the health bar's scale (it sits ON the bar, so it
//             is the smallest text on the map) and the cell tier's stroke and
//             shadow, because a foe stands on any ground too; quicker still,
//             since a melee wheel lands one every beat, and it does not stack
//             (a scatter of its own keeps back-to-back hits apart).
//
// dy is the offset from the viewport centre, and the ladder of values is what
// lets a gain and a fanfare fired in the same moment stack instead of overlap.
const TOAST_BG = '#000c';
const TOAST_TIER = {
  // pad here buys no visible chip — it stops Phaser cropping the shadow's
  // blur at the glyph bounds, which is what makes an un-chipped Text look
  // like its shadow has a straight edge cut through it.
  note:    { font: '12px',      stroke: 0, pad: 6,  padY: 4, depth: 100, dy:  -70,
             bg: null, shadow: { offsetX: 1, offsetY: 1, blur: 4 },
             pop: 0,   hold: 1300, fade: 700, rise: 30 },
  cell:    { font: 'bold 10px', stroke: 2, pad: 6,  padY: 4, depth: 100, dy:  -70,
             bg: null, shadow: { offsetX: 1, offsetY: 2, blur: 3 },
             pop: 90, popScale: 0.7, hold: 700, fade: 500, rise: 14, ease: 'Sine.In' },
  status:  { font: 'bold 12px', stroke: 3, pad: 8,  padY: 4, depth: 102, dy:  -70,
             shadow: { offsetX: 1, offsetY: 2, blur: 3 },
             pop: 140, popScale: 0.6, overshoot: 1.15, hold: 1900, fade: 600, rise: 28, ease: 'Sine.In' },
  damage:  { font: 'bold 10px', stroke: 3, pad: 6,  padY: 4, depth: 96,  dy:  -70,
             bg: null, shadow: { offsetX: 1, offsetY: 2, blur: 3 },
             pop: 90, popScale: 0.7, hold: 90, fade: 520, rise: 13, ease: 'Sine.Out' },
  sub:     { font: 'bold 10px', stroke: 3, pad: 8,  padY: 3, depth: 110, dy: -142,
             pop: 0,   fadeIn: 240, hold: 1800, fade: 700, rise: 60, ease: 'Sine.In' },
  gain:    { font: 'bold 10px', stroke: 3, pad: 10, padY: 5, depth: 101, dy:  -90,
             pop: 140, popScale: 0.6, hold: 1440, fade: 700, rise: 50, ease: 'Sine.In' },
  fanfare: { font: 'bold 10px', stroke: 4, pad: 14, padY: 6, depth: 110, dy: -150,
             pop: 220, popScale: 0.2, overshoot: 1.1, hold: 1800, fade: 700, rise: 60,
             ease: 'Sine.In' },
};

// Inventory category tabs (the top bar of the two-bar bottom HUD). The order
// here is the on-screen left→right order. The table itself (INV_CATS /
// INV_CAT_BY_KEY / invCatForItem) is a map over item KINDS, so it lives with
// the catalog in items.js.
// Slot draw order within each gear tab (owned slots only are rendered).
const INV_RELIC_ORDER = ['pickaxe', 'axe', 'sword', 'dagger', 'lance', 'bow', 'musket', 'staff', 'amulet', 'watering_can', 'hoe', 'net', 'fishing_rod', 'bag'];
const INV_ARMOR_ORDER = ['helmet', 'chestplate', 'leggings', 'boots'];
// Only the active weapon auto-engages or auto-fires in _combatTick;
// the others sit inert until switched to (the Equip button under the Relics
// tab — syncEquipButton — or obtaining/forging a new one — see Gear.equip).
// Gear.meleeActive permits close combat while armed, or bare-handed while no
// weapon is owned; manually unequipped hands stay idle.
const WEAPON_SLOTS = Gear.WEAPON_SLOTS;

// Where fauna may NEVER step (WATER / buildings / roads / cave wall) is
// Combat.faunaBlocksCell, beside the creatures it governs.
//
// The MONSTER table is Combat's too — Combat.MONSTERS / Combat.monster(kind),
// the roster (every kind an enemy_roster.js row) with the giants and the cave
// doubling derived there, registered at load. It
// lived here until Sep 2026, which meant combat.js could only answer about a
// real foe once app.js had booted and handed the table over, and every
// headless test of one ran on a copy lifted out of this file by regex.

// The trapper's interval and wind-up live on its enemy roster row. A laid
// snare may occupy a point on the approach up to this many cells beyond the
// row's preferred distance; the AI still acquires targets at declared range.
const TRAPPER_LAY_SLACK_CELLS = 2;
// THE MAGIC TRAP (traps.js MAGIC TRAP note): what it does to the enemy that
// steps on it, both DERIVED —
//   the HOLD is one staff beat (Combat.fireIntervalMs('staff'), 5 s): long
//   enough that the slowest weapon the player owns lands a shot on a foe that
//   cannot step out of the line. It is the Frost Powder's freeze
//   (c._frozenUntil) — one lane, a second reason.
//   the DAMAGE is one tier-2 bow shot (Combat.shotDamage at the item's own
//   BASE_TIER): the trap is a tier-2 weapon that fires once.
const MAGIC_TRAP_HOLD_MS = Combat.fireIntervalMs('staff');
function magicTrapDamage() {
  return Combat.shotDamage({ bow: { tier: BASE_TIER.magic_trap } }, 'bow');
}
// How often the trap scan runs. Foes step on a multi-second beat, so ten
// times a second can never miss one crossing a cell.
const MAGIC_TRAP_TICK_MS = 100;

// What a kill pays — enemyBounty, MONSTER_TREASURE_CHANCE,
// ELITE_TREASURE_CONTEXT and eliteDropTier — is Combat's, derived from the
// same HP pool the fight drains (Combat.ENEMY_COIN_PER_HP).

// What a tame pet hunts is its row's `prey` in SpriteLayout.CREATURE_BEHAVIOUR
// (still a hoisted Set, so wanderCreatures' per-step scan allocates nothing) —
// beside what else that kind does, rather than in a pair of consts here that
// only the one scan could find.
// The creature-AI helpers (slime gait, flee / stalk pacing, ghosts, monster
// rout and wander-off, wardTrip) live in src/creature_ai.js, loaded before this file.
// ── The doorstep greeter ─────────────────────────────────────────────────────
// Where the mode's guaranteed creatures are seated around the starting trailer
// (`_placeHomeGreeter`). WHAT is seated, HOW FAR out and in WHICH DIRECTIONS
// are all the mode's to say — `homeGreeter` / `homeGreeterCells` /
// `homeGreeterDirs`, one row in the difficulty table (easy: one chicken close
// by; hard: a slime on each side, well out). These are the PLACER's own limits,
// and they hold whatever the row asks for.
// Chebyshev cells throughout, so every band here is a square ring.
// The floor keeps a greeter off the player's own cell and out of the trailer's
// doorway — a creature spawned underfoot would be on top of the player before
// the first frame drew.
const HOME_GREETER_MIN_CELLS = 2;
// The ceiling is the sim bubble: past it a creature is frozen at its seat (see
// CREATURE_SIM_CELLS), so a greeter out there would be a statue until the
// player walked at it — which is not a greeting. Derived, never retyped, so
// widening the bubble takes the ring's ceiling out with it.
const HOME_GREETER_MAX_CELLS = CREATURE_SIM_CELLS;
// How far off its ideal seat a greeter may be nudged to find legal ground —
// around a road band, a pond, a sprite already standing there. Small on
// purpose: a direction the tile cannot seat within this is left empty rather
// than filled by a creature that has wandered into some other direction's
// arc. The ceiling above still clamps the result.
const HOME_GREETER_SLACK_CELLS = 2;
// The compass points `homeGreeterDirs` names, as cell offsets. The name is
// what goes in the creature's id, so a seat the player dealt with stays dealt
// with per direction (save.caught is checked by id).
const HOME_GREETER_DIR_VEC = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };
// ── Home is pest-free until the first harvest ────────────────────────────
// A slime sits on your crops and drains the slime row's dmg (enemy_roster.js)
// a second, a crow eats the crop outright, and the opening session is the one stretch a player has
// nothing to answer either with: no weapon, no relic, an empty bag and a
// ladder telling them to stand still and till. Meeting a pest there is not a
// fight, it is the tutorial being interrupted — so until the save's FIRST
// CROP IS HARVESTED (save.hasHarvested, stamped at the harvest site in
// interact.js) the fauna spawner seats no slime and no crow anywhere near the
// starting anchor. It is a spawn rule, not a cull: the same number of each
// spawn per tile, they just land outside the home area (the count is
// preserved by retrying the cell, see tryPlace), and the rest of the map is
// as it always was — walk a couple of hundred metres and there they are.
//
// Baked into the tile at build time, so a tile built during the grace period
// keeps its clear home area until it is rebuilt: no pest pops into being at
// the player's feet the moment the first crop comes in.
//
// Chebyshev radius of the amnesty, in cells. The starter home's own ring
// reaches 16 (HomeArea.RING_MAX_CELLS) and the relic chest sits at 11, so this
// covers everything the opening asks a player to walk to, plus a few cells
// so a pest isn't spawned right on the edge of it.
const PEST_FREE_CELLS = 20;
// The starter stash (_scatterStarterStash): one crate per entry, scattered in
// the resource ring around home — past the trail and the soil plot, inside
// the ring of trees and rocks (HomeArea RING_MIN..RING_MAX, 6..16) — so it is
// found while gathering rather than handed over at the door.
const STARTER_STASH = [
  { id: 'book', qty: 1 }, { id: 'book', qty: 1 }, { id: 'book', qty: 1 }, { id: 'book', qty: 1 },
  { id: 'rope', qty: 1 }, { id: 'trap_disarm_kit', qty: 1 },
];
const STARTER_STASH_R_CELLS = [8, 16];
// How long a wounded enemy keeps its floating health bar after the last hit.
// A bow shot lands from clear across the screen, so without this the only
// feedback for a hit would be the foe eventually vanishing — but a bar that
// never faded would clutter a cave full of monsters you shot once.
const ENEMY_HEALTH_RING_MS = 4000;
// Damage numbers are throttled per foe: a fight can land more than one blow in
// a moment (a melee swing and an arrow arriving together, a piercing bolt
// crossing a pack), so damage accumulates between beats and pops as one
// rounded number rather than stacking overlapping labels on the same bar.
// Nothing is lost to the throttle — the kill blow flushes whatever it held.
// The melee wheel lands whole blows at Combat.MELEE_INTERVAL_MS, slower than
// this beat, so each pops on its own.
const DMG_POPUP_BEAT_MS = 500;
// The tool drawn in the middle of a work wheel (_setWorkProgressIcon). Near
// full strength so the tier's colour reads — it is the only thing on the
// wheel that says WHICH tool you are swinging — but a touch under 1 so the
// sprite being worked still shows through, as the ring's own alphas do.
const WORK_TOOL_ALPHA = 0.85;
// Screen-px lift on a drawn shot. Shots fly between FOOT positions (the anchor
// every creature and the player use), so without this they'd skim the ground
// under the bodies they hit.
const SHOT_DRAW_LIFT_PX = 10;
// How far to the side of the body the staff's next bolt charges (_drawStaffCharge).
const STAFF_CHARGE_HAND_DX = 7;
// The staff bolt's glow (_boltGlowKey): the baked texture's edge, in px, and
// how many of the bolt's recent positions its comet trail keeps, how far
// apart (in cells — distance, not frames, so the tail is the same length at
// any frame rate). The sparks a
// bolt throws off a foe it passes through are in the bolt's own colour.
const BOLT_GLOW_TEX_PX = 64;
const BOLT_TRAIL_N = 8;
const BOLT_TRAIL_STEP_CELLS = 0.12;   // trail points this far apart: ~a cell of comet
// A shiny turret's arrow of light (Combat.turretShot `shiny`): the halo's
// radius on the head, in px, off the same glow texture; the trailing one is
// smaller and fainter (_drawShots).
const SHINY_ARROW_GLOW_PX = 9;
// A shot's colour by tier: the relic's MATERIAL colour (MATERIAL_TIERS
// .color), the slot's own for a tier the table lacks. One answer for the
// bow's arrow and the staff's bolt, stamped on the shot where it is loosed
// and read by the staff's charging orb, so the orb and the bolt it becomes
// are the same colour.
function shotTierColour(slot, tier) {
  const c = TIER_BY_NUM[tier]?.color;
  return c != null ? c : Combat.SHOT[slot].color;
}
// The arrow leaves a few pixels below its own variant's visible crown.
// SHOT_DRAW_LIFT_PX is its final lift at the target (see _drawShots).
// How often the set of on-screen turrets is re-scanned while enemies are on
// screen. Turrets don't move, and the objects list of nine tiles is far too
// long to walk every frame.
const TURRET_SCAN_MS = 300;
// Crows ignore potato crops — they won't notice, orbit, land on, or eat them.
// The rule (and its crop set) now lives in crops.js; this stays as a free-
// function alias because the crow pest logic calls it bare in several spots.
function raiderEatsCrop(p) { return Crops.raiderEats(p); }

// --- Debug ---
// WASD and arrow keys move the player at DEBUG_SPEED_MUL × walk speed only
// with `?debug=true`. The keyboard takeover this gates (see the WASD block in
// update() and the SPACE/T/F bindings below) latches GPS off for the rest of
// the session on the first keypress it sees, so the default must never expose
// it to a GPS-tracked Chromebook or Bluetooth keyboard.
const DEBUG = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('debug') === 'true';
const DEBUG_SPEED_MUL = 10;
// Dragon Powder is not a movement mode — it's a stat buff wearing a dragon
// sprite. For its minute the player walks as if they had boots at this
// tier (one past Frost, see items.js steerSpeedMul / steerEnergyCost) and hits
// twice as hard (interact.js). The Speed potion stands in a tier higher still.
// Straying from your real position, in cells. Inside this ring stick walking is
// cheap (you're pottering around the spot you're actually standing on) and the
// character reads normally; outside it the walk costs full price and the
// character darkens the further out they get.
// Fog of war: how much of the starting neighbourhood is known ground before
// the player has walked a step. See _revealStarterTrail — the onboarding trail
// is a sightline chain (walk to the crate you can see, and the next is in
// view), and the walk's own 3-cell reveal cannot carry that on a fresh save.
//
// HOME is the player's own block, which they are not discovering: the tutorial
// pocket _placeStarterTrail clears and curates (CLEAR_R = HomeArea.POCKET_CELLS)
// AND the first ring of scenery seated just outside it, so the trees and rocks
// ringing the opening screen are lit rather than sitting under the wash.
//
// It is ONE CELL PAST WHAT THE PLAYER CAN SEE, and that is the whole rule:
// the viewport is VIEW_CELLS (11) across with the player in the middle, so
// sight reaches 5 cells and the fog starts at 6 — visible at the corners of
// the opening screen, a step away on every axis. Derived from VIEW_CELLS, not
// picked: floor(VIEW_CELLS / 2) + 1, kept as a literal only because the node
// harness lifts these constants out of the source text (test/node/run.js).
// It was 10 until Sep 2026 — nearly two screens of free map, so a new save
// opened with no fog anywhere in frame and the feature only announced itself
// several streets from home. Anything BELOW 6 is the other bug: the reveal
// stops short of the rendered frame and the player spawns inside a ring of
// wash around their own house (both bounds are pinned in fog.test.js).
// TRAIL is the margin around each crate and the relic chest, wide enough that
// a crate reads as sitting on ground rather than punched out of the dark, and
// narrow enough that the map still opens up by being walked rather than by
// spawning — it is what carries the sightline chain now that HOME does not.
const HOME_REVEAL_CELLS = 6;
const TRAIL_REVEAL_CELLS = 5;
// How close a road or path has to pass to the starting anchor for the supply
// crates to be laid along its shoulder instead of spread down the walk to the
// relic chest (see _placeStarterTrail). The objective chip literally says
// "supply crates were left along the road nearby", so when there IS a road
// nearby, the crates keep its word. 6 cells (~40 m) is "very near": the kerb
// is in view from the doorstep, so the trail still starts with a crate the
// player can see.
const NEAR_ROAD_CELLS = 6;
// The potato seed crate seats within this many cells (Chebyshev) of the
// anchor, the doorway row the player starts on: inside the opening view
// (VIEW_CELLS across, the player in the middle), so it is in sight the
// moment they step outside (starter.js placeStarterTrail).
const STARTER_DOORSTEP_CELLS = 2;
// THE FISHING POND (see _carveStarterPond). A 2x2 of open water carved TWO
// SCREENS out from Home — POND_MIN_CELLS is 2 × VIEW_CELLS (11), pinned by
// starter_pond.test.js — so it sits past the relic chest (one screen) and the
// starter ring (16), something to find on the second outing rather than part
// of the opening screen. The band widens to POND_MAX_CELLS so a spawn whose
// two-screen ring is all street or floor still gets one. When a POI chest
// stands in the band, the pond seats within POND_POI_CELLS of it, so the walk
// to the shop or the park is the walk to the water.
const POND_MIN_CELLS = 22;
const POND_MAX_CELLS = 30;
const POND_POI_CELLS = 3;
const NEAR_GPS_CELLS = 3;
// The body takes a hit: how long the character flicks red (_flashPlayerHit /
// _updatePlayerAura) and what red. Short — it is a flinch, not a state; the
// empty-tank aura is the state, and it pulses on its own clock.
const HIT_FLASH_MS = 160;
const HIT_FLASH_TINT = 0xff5a5a;
// A buff's expiry must move by more than this for _announceStatuses to call
// it landed again (a timer rewritten to the same deadline is not news).
const STATUS_EXTEND_SLACK_MS = 1000;
// UNNOTICED: how far the body fades while nothing can perceive it (scene
// isUnnoticed — a Shadow Powder's minute, or collapsed on an empty bar). Low
// enough to read as a ghost at a glance, high enough to keep the character
// legible against dark ground: you still have to steer this thing, and on hard
// mode a downed player walks the whole way home wearing it.
const UNNOTICED_ALPHA = 0.42;
// The contact shadow's own alpha, which the ghost fade multiplies so the body
// and the mark it casts fade TOGETHER — a solid shadow under a translucent
// character reads as a render bug rather than as a ghost. Two levels because a
// flying dragon has left the ground (_applyDragonSkin sizes it to match).
const PLAYER_SHADOW_ALPHA = 0.34;
const PLAYER_SHADOW_ALPHA_FLYING = 0.20;
const NEAR_GPS_COST_MUL = 0.2;      // 80% off inside the ring
// How big a bite the stick walk takes when it bites. The per-cell cost
// (steerEnergyCost, boots-scaled) is banked fractionally and spent in LUMPS
// of this many pips rather than one pip at a time — bare-handed that is 2⚡
// every 2 cells instead of 1⚡ every cell, so the bar steps in a figure the
// player can read at a glance and the throttled pop has something to say when
// it fires. The rate per cell is untouched: this is the GRAIN of the drain,
// not its price, and dividing the same cost into fewer, bigger debits is the
// whole point — a one-pip trickle under a 1200ms pop window reads as the bar
// fraying rather than as travel costing something.
const STEER_DRAIN_LUMP = 2;
// FOOTPRINT TRAIL geometry (the dots dropped behind a walking player).
//
// The dots were round and 3px, dropped dead on the body's centreline — one
// track of pebbles, which read as a dotted line rather than as somebody having
// walked past. These four numbers turn them into prints: smaller, oval, laid
// along the step, and alternating either side of the line of travel like a
// real pair of feet.
//
// The stance is MEASURED, not picked: in the cyan farmer's 16px frame
// (SpriteLayout.PLAYER_ART.farmer — the base sheet every save starts on) the
// two feet sit at x 5–6 and 9–10 on the bottom art row of the front pose,
// i.e. ±2px either side of the art's midline. Scaled by playerScale at draw
// time, that is where the sprite's own feet are, so a print lands under the
// foot that made it.
const FOOT_DOT_R = 3 * 0.7;          // was a flat 3px circle — 30% smaller now
const FOOT_DOT_LONG = FOOT_DOT_R * 1.15;   // semi-axis ALONG the step…
const FOOT_DOT_ACROSS = FOOT_DOT_R * 0.8;  // …and across it: a slight oval, not a slot
const FOOT_STANCE_HALF_ART_PX = 2;   // half the sprite's stance, in frame px
// THE BASE ART. The player's frame, feet and scale are facts about the cyan
// farmer's sheet, read off the one table that owns its layout
// (SpriteLayout.PLAYER_ART.farmer) rather than copied here: how far its
// visible FEET sit below the centre of its frame in TEXTURE px (footDrop),
// its frame edge (fh) and the scale it is drawn at. playerFeetNudgeY
// multiplies the drop by playerScale, which is what keeps the feet on the
// GPS fix; a calling or the bicycle swaps in its own row's numbers
// (_syncPlayerSkin). The head stands half the frame plus the feet drop
// above the fix.
const PLAYER_FEET_DROP_PX = SpriteLayout.PLAYER_ART.farmer.footDrop;
const PLAYER_FRAME_PX = SpriteLayout.PLAYER_ART.farmer.fh;
const PLAYER_ART_SCALE = SpriteLayout.PLAYER_ART.farmer.scale;
// THE FACING CHEVRON (_drawMarkers): an open V on the ground ahead of the
// feet, in screen px along the heading (tip, arm) and across it (halfW).
// TILT squashes ground-plane screen-y for the south camera, so north/south
// headings read shorter than east/west, as floor paint would.
const FACING_CHEVRON = { tip: 16, arm: 10, halfW: 4.5, outlineW: 3.2, fillW: 1.6 };
const FACING_CHEVRON_TILT = 0.6;
// THE COLLAPSE POSE. At zero energy the player is not standing: the reach is 0,
// nothing hunts them, no trap springs under them (Combat.playerDowned — the one
// expression all of that reads). A body that is upright in the picture while
// every rule treats it as down is the picture lying, so the sprite lies down
// too — a quarter turn onto its front, where it fell.
//
// Phaser rotation is CLOCKWISE-positive and turns about the sprite's own
// centre, so a quarter turn pitches the walker head-first onto the face it has
// been showing the camera and lays it head to the screen-right. That is the
// whole of the pose's shape; where it SITS is the other half, and the two are
// one lane — playerBodyDy(), which the body, its halo and the labels over its
// head all read. Standing, the sprite's centre rides playerFeetNudgeY above the
// fix so the FEET land on it (see PLAYER_FEET_DROP_PX); collapsed, the body is
// on the ground with its MIDSECTION on that same point — which is a drop of
// exactly the nudge it stood up by, so the pose costs no second constant.
const PLAYER_DOWNED_ROTATION = Math.PI / 2;
// Where an energy pop hangs (_popEnergy). On a cell that isn't the player's,
// its bottom clears the cell's TOP EDGE by ENERGY_POP_LIFT_PX. On the player's
// own cell the player's head is in the way, so it clears the HEAD by the same
// margin instead: the head is half the frame plus the feet drop above the fix
// (the feet ARE the fix — see playerFeetNudgeY), at the scale the base art is
// drawn, so this is derived from the art, not tuned to it.
const ENERGY_POP_LIFT_PX = 4;
// THE DRAIN ROLL-UP's window: every per-frame drain or regen on the body
// (a trap's bleed, lava, the stick walk, thorns and spikes, a rest's gain)
// banks into _bankDrain and ONE flush in update() pops each lane's total
// once per window — one clock for all, so two hazards at once read as two
// numbers rather than a stagger; the monsters' roll-up (scene_creatures.js)
// keeps the same beat.
const DRAIN_POP_MS = 1200;
const ENERGY_POP_HEAD_PX = Math.round((PLAYER_FRAME_PX / 2 + PLAYER_FEET_DROP_PX) * PLAYER_ART_SCALE) + ENERGY_POP_LIFT_PX;
// How long the stick must sit idle before the character walks itself home.
//
// This is a DEBOUNCE, not a pause — it exists so lifting a thumb to reposition
// it doesn't send the character trotting back the instant you let go. Long
// enough that stopping to look around, line up a tap, or shift your grip is
// simply standing still; short enough that a player who has genuinely finished
// walking isn't left waiting on a character that won't come back.
//
// It has been both too long and too short. At 3000 ms it read as the character
// ignoring you. Chasing that, it went to 700 ms and then 500 ms, which is a
// hair-trigger: players nudge themselves along in short pushes, and every beat
// between pushes started a return, so the character was forever leaning back
// against the direction of travel. 5000 ms is the number playtesting settled
// on — past the longest natural gap between two deliberate stick pushes, so the
// walk home only ever starts when the player has actually stopped.
//
// The timer only decides when the return BEGINS, and it begins gently: the
// speed eases in over WALK_HOME_RAMP_MS below rather than switching on at full
// pace, so even a push that lands just after the timer expires gives up almost
// no ground. That ramp is what keeps a longer debounce from feeling like a
// cliff in the other direction.
const WALK_HOME_IDLE_MS = 5000;
// How long the walk home takes to reach full pace once it starts. Squared, so
// the first fraction of a second is nearly stationary — that is what stops an
// interrupted nudge from reading as the character fighting you — and the last
// stretch is at normal walking speed.
const WALK_HOME_RAMP_MS = 1100;
// The walk home is a little BRISKER than a stick walk. The player has already
// stopped and is watching the character close a gap they didn't ask for frame
// by frame, so the return should read as purposeful, not as the same stroll
// that opened it — but it is still a walk (the too-far case below places the
// body outright), so it stays well under the 2× that would read as running.
// Multiplies the stick pace (walk × boots) once the ramp is at full.
const WALK_HOME_SPEED_MUL = 1.5;
// ...and how long before the walk home SHOWS ITSELF (_drawWalkHomeHint). The
// hint is deliberately quieter than the walk: a player who has just let go of
// the stick knows perfectly well what the character is doing, so the lead line
// stays out of the way until the stick has been untouched for this long.
//
// It has to stay LONGER than the walk's own delay (or the lead line appears
// before there's a walk to lead) but not so much longer that it never shows:
// a typical return is over in a couple of seconds, so a hint that waits much
// past the walk's start only ever appears on very long journeys home. Tracks
// WALK_HOME_IDLE_MS — it is that plus a beat and a half.
const WALK_HOME_HINT_IDLE_MS = 6500;
// Runtime names derive from items.js's CONSUMABLE_SPEC, the one owner read by
// gameplay, item copy and the Drink / Use button. A TIMED consumable's length
// is read off its row at the use (_useTimedBuff) — no alias of it lives here.
// Each tome's own cooldown is CONSUMABLE_SPEC[id].cooldownMs (an hour unless
// its row says otherwise — items.js TOME_COOLDOWN_MS); how many may rest at
// once is Gear.spellSlots (the amulet).
// A tome's spell is HALF its potion's (items.js TOME_MUL, the row's `tome`).
const GROWTH_POWDER_R_M = CONSUMABLE_SPEC.growth_powder.radiusM;
// The Scroll of Thunder's flash (CAST_ROWS.thunder_scroll) — long enough to
// read as lightning, short enough not to blind the next tap. Its damage is
// items.js THUNDER_DMG, beside the ✦ line that quotes it.
const THUNDER_FLASH_MS = 350;
// Potion of Blight: for its minute a round aura on the ground around the
// player hurts every ENEMY whose centre is inside BLIGHT_R_CELLS cells of the
// feet, BLIGHT_DPS HP a second (_tickBlightAura). A plain Euclidean radius on
// purpose — it is a smooth circle, not the per-cell reach staircase — and the
// baked 'aura_blight' texture is drawn exactly that wide, so the edge the
// player sees is the edge that bites.
const BLIGHT_R_CELLS = auraRadiusCells(CONSUMABLE_SPEC.blight_potion);
const BLIGHT_DPS = CONSUMABLE_SPEC.blight_potion.damagePerSecond;
// SHOP_CHARM_MS (the Flowers charm) lives in items.js beside the Flowers ✦
// line that quotes it.
const DRAGON_WALK_COST_TIER = CONSUMABLE_SPEC.dragon_powder.movementTier;
const SPEED_POTION_WALK_COST_TIER = CONSUMABLE_SPEC.speed_potion.movementTier;
// Coffee: unlike Dragon Powder / the Speed potion (which OVERRIDE the walking
// tier used for stick-walking to a fixed high number), coffee is a common
// crop, not a rare potion — so it just gives a caffeine buzz of
// COFFEE_BOOT_BOOST tiers for 3 minutes, stacking additively on top of
// whatever tier is already in play (worn boots, Dragon, or the Speed
// potion), capped at the same ceiling those top out at so a coffee can't
// out-tier the rarest buff. The number is TWO — the comment said "+1 tier"
// for a while after the constant went to 2, and so did the item-effect line
// the player reads (items.js ITEM_EFFECTS); both quote the constant now.
const COFFEE_BOOT_BOOST = CONSUMABLE_SPEC.coffee.speedTierBoost;
// THE REFUSAL that keeps the item: "<why> — <noun> kept." — a cast with no
// foe in sight, an Antidote with nothing to cure, a map with no chest.
function kept(why, noun) { return `${why} — ${noun} kept.`; }
// ONE <style> per rule set, injected once under `id` (the HUD chips, the
// status row, the move pad): a second call with the same id is a no-op.
function ensureStyle(id, css) {
  if (typeof document === 'undefined' || document.getElementById(id)) return;
  const st = document.createElement('style');
  st.id = id;
  st.textContent = css;
  document.head.appendChild(st);
}
// A control that sits OVER the map swallows the press, so no tap lands on
// the world under it; its own click handler says what it does.
function swallowTaps(el) {
  for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown'])
    el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
}
// ── THE MARKERS ─────────────────────────────────────────────────────────────
// Every bearing drawn at the map's rim is a row here, drawn by _drawMarkers
// (each through _drawMarker): `key` on `store` ('save' survives a reload;
// 'scene' is session state) holds the row's marks — a list (Buffs.marks /
// withMark), so any number of bearings, of one row or many, show at once —
// the `color`, the `shape` (a dot, or the
// delivery's arrow), `tracked` for a find that moves (re-read twice a second
// through _telescopeTrackedTarget), and `clearWhen(scene, m)` — the row's
// own reason to drop a mark besides its `until` passing. Every mark points
// at something on the floor it was made on, so switching floors clears them
// all (_clearMarkers). The Pairy's mark stays session state
// (Buffs.KINDS.compass and player_time.js read scene.pairyCompass).
const _markClaimed = (s, m) => setOf(s.save.opened).has(m.targetId) || dayLedgerAges(s.save).get(m.targetId) === 0;
const MARKERS = [
  // The Pairy marks its chest in cyan until opened or its food effect expires.
  { key: 'pairyCompass', store: 'scene', color: 0x45e5ff, source: 'Pairy', label: 'Chest', shape: 'dot', clearWhen: _markClaimed },
  { key: 'telescopeCompass', store: 'save', color: 0xffd24a, source: 'Telescope', label: 'Find', shape: 'dot', tracked: true },
  // A neighbour's directions (npc.js interact); the mark names its speaker.
  { key: 'wayfarerCompass', store: 'save', color: 0x4488ff, source: 'Directions', label: 'Find', shape: 'dot', tracked: true },
  // A map expires by wall clock, including reloads.
  { key: 'treasureCompass', store: 'save', color: 0xff5555, source: 'Map', label: 'Treasure', shape: 'dot', clearWhen: _markClaimed },
  // The delivery waypoint — a solid WHITE arrow at the house the player picked
  // (openDeliveryMenu), cleared once they arrive or the house has been fed.
  { key: 'deliveryCompass', store: 'scene', color: 0xffffff, shape: 'arrow',
    clearWhen: (s, m) => Delivery.isSatisfied(s.save, { id: m.id })
      || Math.hypot(m.x - playerWorldM(s).x, m.y - playerWorldM(s).y) < s.cellM * 1.2 },
];
// The starter ladder's bearing (update: _starterGuidanceGoal) wears the same
// rim dot and label as a MARKERS row, but its target is derived each step
// rather than stored, so it is drawn beside the rows instead of as one.
// The label names the place the dot leads to: a crate fallback says so.
const STARTER_MARK = { key: 'starterGuide', color: 0xa7ffb0, source: 'Tutorial' };
// The GPS fix's own rim bearing (_drawGpsRimDot): the ring's gold (UI_GOLD,
// the same 0xffe066 the 'gps_ring' bake and the walk-home lead wear), and a
// MICRO dot — smaller than a find's (EDGE_DOT_R) because it is not a place
// to walk to, it is where you are.
const EDGE_DOT_R = 3;
const GPS_RIM_DOT = { color: 0xffe066, r: 2 };
const STARTER_GOAL_LABELS = { plant: 'Plot', water: 'Crop', restore: 'Wreck', harvest: 'Crop', sell: 'Home' };
function starterGoalLabel(step, goal) {
  if (goal?.kind === 'groundstack') return ITEM_BY_ID[goal.itemId]?.name || 'Supplies';
  if (goal && String(goal.id || '').startsWith('chest_start_')) return goal.crate ? 'Supply crate' : 'Relic chest';
  return STARTER_GOAL_LABELS[step && step.event] || 'Supply crate';
}
// ── WHO IS TOLD OF A KILL ───────────────────────────────────────────────────
// Every ledger resolveDefeat reports a fallen foe to, in order, each judging
// the credit by ONE question — Macros.slainByPlayer: the id in save.caught
// and a blow of the player's side (Combat.isPlayerKill). Maud's archer and
// the fire-breath demon ask it inside their own `defeated`; the castle's
// board asks it here; the guild bounty pays whoever felled the last foe.
const KILL_LEDGERS = [
  (s, v, source) => StoryEncounters.defeated(s, v, source),
  (s, v, source) => DragonStory.defeated(s, v, source),
  // The kind as-is: each enemy or game animal is its own quest target,
  // never credit toward its base kind's. A turret's kill is not the player's job done.
  (s, v, source) => {
    if (typeof Quests === 'undefined' || !Macros.slainByPlayer(s.save, v.id, source)) return;
    if (Quests.onKill(s.save, v.kind)) s.flashAtPlayer('Castle quest progress.');
  },
  (s, v) => { if (v.bounty) s._guildBountyDefeat(v); },
];
// The day-ledger ids (Macros.markToday / usedToday) of the guild bounty out
// today and the dusk safety card — a UTC day each, in the one ledger.
const GUILD_BOUNTY_LEDGER = 'guildbounty';
const SAFETY_DUSK_LEDGER = 'safety:dusk';
// A soft disc for a baked glow (the ghost's glow, the Blight aura): a radial
// gradient from the centre to the rim over `stops` ([offset, rgba]) filling
// an S×S canvas.
function paintRadialDisc(ctx, S, stops) {
  const grad = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  for (const [at, rgba] of stops) grad.addColorStop(at, rgba);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
}
// Bake the boundary with the fill so every aura marks its exact reach,
// including Canvas rendering where sprite tint is unavailable.
function paintAuraDisc(ctx, S, color) {
  const rgb = `${(color >> 16) & 255}, ${(color >> 8) & 255}, ${color & 255}`;
  paintRadialDisc(ctx, S, [[0, `rgba(${rgb}, 0.12)`], [0.8, `rgba(${rgb}, 0.3)`], [1, `rgba(${rgb}, 0)`]]);
  ctx.strokeStyle = `rgba(${rgb}, 0.85)`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S / 2 - ctx.lineWidth / 2, 0, Math.PI * 2);
  ctx.stroke();
}
// Tap diagnostics (interact.js _tapDiag): when on, a canvas tap that produces no
// visible action flashes WHY (out-of-bounds / busy wheel / nothing here), to
// debug "taps randomly stop working". On by default in DEBUG builds; force on
// anywhere with ?debugtaps in the URL. Set window.DEBUG_TAPS = false to silence.
if (typeof window !== 'undefined') {
  window.DEBUG_TAPS = DEBUG || /[?&]debugtaps\b/.test(location.search || '');
}

// --- Tap reach. There is no reach constant in this file. ---
// Every non-fauna target is hit-tested against its OWN CELL (interact.js
// findItemInTapCell / sameAbsCell) — the old per-target tap-precision radii
// that lived here are gone, because any disk wide enough to cover its own cell
// also spilled into the neighbouring ones. Creatures use a drawn-sprite box
// (interact.js, off SpriteLayout.creatureTapSpanPx) — they move and aren't
// cell-bound. The "too far" gate is ONE rule, interact.js tooFar →
// coords.js cellInReach: does the cell overlap the circle centred on the
// player's exact position? The lightmap uses the same reachRadiusM, so any
// partially lit cell is tappable.

// The one wording for "that would not fit". It is raised from two places —
// the deferred flash after an addToInv rejection, and the buy modal refusing a
// purchase — and they had drifted into 'bag full' and 'Bag full', the same
// sentence twice in two registers. A Bag relic is what fixes it, so the line
// names the fix rather than just the wall.
const BAG_FULL_MSG = 'Bag full — sell or eat first.';
// flashShiny's default headline — and the one that earns the first-shiny story card.
const SHINY_FIND_TITLE = '✨ SHINY FIND ✨';
// Fort slot machine (presentFortSlots): what can be a prize, and the reels'
// animation — a flicker every FORT_SLOT_TICK_MS, the first reel stopping at
// FORT_SLOT_FIRST_STOP_MS and each next one FORT_SLOT_STOP_GAP_MS later.
const FORT_SLOT_KINDS = ['seed', 'produce', 'magic', 'supply', 'ores'];
const FORT_SLOT_EXCLUDE = new Set(['book']);   // a Book reads itself on pickup
const FORT_SLOT_TICK_MS = 70;
const FORT_SLOT_FIRST_STOP_MS = 700;
const FORT_SLOT_STOP_GAP_MS = 450;
// The machine's STAR symbol (ShopsMath's wild): the small gold star of the
// pickup sheet — frame 115, beside the memory's bigger star (116) —
// so a star on the reel reads as the memory's little cousin, not the memory.
const FORT_SLOT_STAR_FRAME = 115;
// The jackpot fanfare OVER A DIALOG (flashJackpot's DOM form): the canvas
// toast can't be seen through a DOM modal, so while one is open the same
// banner is set in HTML above it — larger than the canvas one (26px), since a
// dialog is what it has to out-shout — seated this far down the map square
// (over the dialog's header, clear of its body), with the same star burst.
const DOM_FANFARE_PX = 34;
const DOM_FANFARE_Y_FRAC = 0.16;
const DOM_FANFARE_SPARKS = 14;
// The other line every player meets constantly: an action they cannot afford.
// It was a bare lowercase fragment at three call sites — the stick, the cave
// dig and the shared spendEnergy gate — and it named the STATE without the
// remedy, so a player at 1⚡ was told "too tired" and left to work out that
// energy comes back from food, from their own home, and from a campfire. Three
// words longer, and it is the whole answer.
const TOO_TIRED_MSG = 'Too tired — eat or rest.';

// What the Eat button wears while the bite cooldown holds (Energy.canEat, ten
// seconds between mouthfuls — see syncEatButton). The ready face is the HUD's
// success green (UI_GREEN on a #4a8c4a edge); these are that same pair drained
// toward the chrome, so the waiting button reads as the SAME control counting
// down rather than a different, disabled one. Deliberately not the control
// gold: in this palette gold means "a thing you press", which is exactly what
// this is not for the next few seconds.
const EAT_COOLING_INK  = '#6f8f74';
const EAT_COOLING_EDGE = '#37522f';

const COLORS = {
  // Ground HSL saturation +0.1, lightness -0.1 after palette review.
  // POST-APOCALYPTIC FARM PALETTE. The world is a neighbourhood going back to
  // seed: sun-bleached, dust-blown, overgrown rather than landscaped. Every
  // ground tone is pulled toward khaki / olive / grey-brown, and saturation is
  // kept low so the eye reads the world as backdrop.
  //
  // YELLOW IS RESERVED FOR PLAYER INTERACTION — menus, buttons, the stick,
  // money, loot. No terrain may claim it, or the one colour that means "you
  // can touch this" turns into scenery. That is why sand, the paths, the
  // farmland mud, the plank floors and tilled soil all sit in grey-brown and
  // olive here rather than golds.
  0: 0x7b8d4e,  // grass — dry meadow khaki-green (was a fresh lawn green)
  1: 0x546540,  // forest — deep desaturated olive
  2: 0xcab48b,  // sand — pale grit; was a golden tan, the worst yellow offender
  3: 0x4f8a97,  // water — murky standing teal, not swimming-pool blue
  4: 0x908353,  // farmland — dull olive-brown mud
  5: 0xa69779,  // residential — dirty concrete
  6: 0x8ea253,  // park — unmown, going to seed
  7: 0x312a24,  // road — asphalt with dust blown over it
  8: 0xa08a67,  // path — a worn grey dust track
  // Building footprints: halfway between original and approved recolour.
  9: 0x9b4a3d,  // building — small house: weathered red brick (Sep 2026: redder, a touch more contrast)
  10: 0x958664, // rock
  11: 0x9e7e50, // building_med — weathered grey-brown plank floor
  12: 0x6b7988, // building_large — civic / castle floor (mid slate; carries a subtle cobble overlay (drawCastleFloorTex), kept darker than the LIGHT rampart walls)
  13: 0x23201b, // road_lg (motorway/trunk/primary) — darkest
  14: 0x2a261f, // road_md (secondary/tertiary)
  // --- Subtype splits — each tile fits into one of three base biomes ---
  15: 0x8c985c, // SCHOOL       (GRASSLAND) — schoolyard: greyer, patchier turf than the meadow around it
  16: 0xa39b84, // COMMERCIAL   (ROCKY)     — grimy floor tile
  17: 0xa68c6d, // INDUSTRIAL   (ROCKY)     — same hue, rust-dusted
  18: 0xa28f64, // PLAYGROUND   (GRASSLAND) — rotting mulch
  19: 0x78884a, // PITCH        (GRASSLAND) — pitch markings long gone
  20: 0x2f462e, // WETLAND      (FOREST)    — dim swampy green
  21: 0x6f833f, // GOLF         (GRASSLAND) — fairway reverting to scrub
  22: 0x6a7844, // ORCHARD      (FOREST)    — olive
  // PIER (transportation:pier OSM lines, painted as T.PIER=23 in worldgen).
  // Base cell colour is the water tone — the wooden plank sprite from
  // Objects/Wilderness/Bridge Beach.png is drawn on top via the cobblePool
  // (see render.js PIER_FRAME). The water peeks through any plank-art alpha
  // so the cell still reads as "walkway over water".
  23: 0x4f8a97, // PIER         (WATER base) — plank sprite overlays on top
  // --- Underground cave biome (depth > 0) ---
  24: 0x5b4f40, // CAVE_FLOOR — packed earth/stone floor (walkable)
  25: 0x332e26, // CAVE_WALL  — near-black solid rock (surface buildings/roads/water)
  26: 0x78240f, // CAVE_LAVA  — molten rock under the buildings on WorldGen.LAVA_DEPTH
  // WASTELAND (27) — unclassified landuse (railway yards, brownfield,
  // neighbourhood outlines). Plays as residential; looks like the abandoned
  // scrub it is: residential's dirty concrete pulled toward dusty khaki.
  27: 0xa9985d, // WASTELAND  — dusty grey-ochre scrub
  // INFLUENCE ZONES (src/zones.js) — the halo a park / church / fuel yard
  // paints over the lot and commercial ground around it.
  28: 0x687143, // GROVE       — forest-depth yellow-olive sward
  29: 0x7c7788, // CHURCHYARD  — weathered grey-purple among the old stones
  33: 0x646351, // ROCKY_GROUND — flat rubble matching mountain edges
  32: 0x665044, // EXCLUSION_ROCK — permanent, non-mineable backyard bedrock
  31: 0x6f6b55, // TAR_YARD    — dark oily ground
  // UNMAPPED (30) — render-only: render.js stamps this on cells whose map tile
  // hasn't loaded yet (never appears in a tile's grid). Dark fog, deliberately
  // darker than every real biome so "beyond the charted world" reads as the
  // same visual language as the distance dim; textures.js drives the animated
  // survey-line shimmer over it (BIOME_TEX[30]).
  30: 0x2b2926,
};

// Which ground takes a hoe — NON_TILLABLE / isTillable / isTillableCell — is
// a terrain-code table, and lives with the catalog in items.js.
// Building terrain alone does not grant rest: ownership belongs to Home.
const BUILDING_TYPES = new Set([9, 11, 12]);
// Resting AT Home (the starter trailer / adopted home shop) fills the bar in
// this many seconds. YOUR OWN PLACE IS THE ONLY BUILDING THAT RESTS YOU: every
// building cell would otherwise make a town one continuous rest spot. A campfire (FIRE_FULL_REST_S)
// covers the out-in-the-wild case; Home rests you on its owned footprint
// and the cells sharing an edge with it.
// Both rates PAUSE while a work wheel runs (see the `working` gate in
// update()): a job done from the doorstep costs its energy on the bar, and
// the rest earns it back only once the wheel has cleared.
const HOME_FULL_REST_S = 50;
// A SIT-DOWN IS A PAUSE, AND THE PAUSE OUTLASTS THE JOB. Pausing the rests
// for the wheel alone was not enough: the starter tree and rock are seated
// 4–5 cells from the trailer (HomeArea.TOKEN_MIN_CELLS..POCKET_CELLS), inside
// Home's ring from anywhere the player can reach them, and the instant a
// bare-handed 9⚡ chop or dig cleared, the rest resumed at 2⚡/s and had the
// whole price back on the bar four and a half seconds later — "mining and
// chopping took no energy", the till bug one lane over. So `working` in update() is ALSO
// true for REST_SETTLE_S after the last moment the player was working: every
// frame a wheel is up, and every spend through spendEnergy (a plant, a
// harvest, a placed rock, the auto-mine's dig), each pushes _restHoldUntil
// out (_holdRest). The rests resume only once the player has done nothing
// for that long — which is what sitting down IS. It is one hold, not a flag
// per job, so the next wheel starter and the next spend inherit it.
// What it is NOT: a stick walk's per-cell drain is travel, not a job (it is
// what the stamina pays for, items.js steerEnergyCost), and a blow from a foe
// is the world's doing — neither holds the rest, so arriving Home by stick or
// wounded rests you the moment you cross the ring.
const REST_SETTLE_S = 10;
// Resting near a lit campfire (burned from a coal on bare ground) refills the
// bar outdoors, but slowly — a full bar in 6 min (slower than any building).
// The trade-off: a fire also repels slimes nearby, so it makes a safe, slow
// recovery spot out in the wild. See the fire-warmth block in update().
const FIRE_FULL_REST_S = 360;
// A CLAIMED castle no longer trades relics — it's the player's own. Its
// castellan lays on ONE feast per Houses.CASTLE_SERVICE_MS, twelve hours
// (save.castleServiceClaimed[key] holds when it was last laid): the bar
// filled outright, and the player too full to eat for Energy.FEAST_COOLDOWN_MS
// (scene_shops.js _castleFeast). The castle's TAX is separate — a daily
// Houses.TAX_GOLD take paid on the tap, flown in by _flyTaxCoins.
// How tax coins fly from a building to the player (_flyTaxCoins): how many
// at most, the fan they lift off in, the arc, the flight, and where on the
// body they land (px above the feet).
const TAX_COIN_FLIGHT = { maxCoins: 10, spreadPx: 18, arcPx: 14, flightMs: 520, staggerMs: 70,
  chestPx: 14, depth: 95 };
// What a house says when the feet walk through it (_houseMutter). Each line
// fits MAP_MSG_MAX.
const HOUSE_WRECK_MUTTERS = ["It's a fixer upper.", 'I would fix that.', 'Needs a little TLC.'];
// What the Hood grunts when a job STARTS with nothing in hand (_barehandMutter,
// owner's copy, Oct 2026). The bare-handed rung of the tool ladder
// (toolDurationMs: 9 s against a Wood tool's 3) is the slow way, and the grunt
// is the hint — one line per job, cycling, on the job's own cell. Only the
// three WORK tools (BAREHAND_MUTTER_TOOLS, the same three _barehandWorkStory
// tells of) grunt: a bare-handed catch or fight is the normal way of those.
const BAREHAND_MUTTERS = ['Oof!', 'Ghhhh!', 'Need tools!'];
const BAREHAND_MUTTER_TOOLS = ['axe', 'pickaxe', 'hoe'];
const WORK_ACTION_LABELS = { axe: 'chopping...', pickaxe: 'mining...', hoe: 'tilling...',
  fishing_rod: 'fishing...', net: 'catching...', sword: 'hunting...' };
// The same head note on an empty bar (Combat.playerDowned). A body lying in
// the road with no caption reads as a glitch, not a collapse: the note names
// the state for as long as it lasts and outranks any wheel (a downed player
// has no wheel — _stopDownedActions cancels it).
const PLAYER_DOWNED_LABEL = 'fainted';
const HOUSE_RESTORED_MUTTERS = ['Eek!', 'Why hello there.', 'Thanks for fixing my house!',
  'Welcome back!', 'Can I offer some tea?'];
const FIRE_REST_R = 3;   // cells — must be within this of a fire to warm up
// Standing IN the hearth, not by it: within this of a campfire's point sets
// any body BURNING (Conditions.DEFINITIONS.burning;
// _tickFireTouch here and SceneFire._tickUnitFire for other units). Under a cell,
// so the warmth ring (FIRE_REST_R) stays safe ground.
const FIRE_TOUCH_CELLS = 0.6;
// Home's light, ward and story delivery retain the broad ring. Passive rest
// uses owned building cells and edge neighbours (isRestingAtHome).
const HOME_R = 4;   // cells — Home's light / ward / story ring

// Time-since-tab-close that grants the FULL energy bar back (1h, pro-rated
// linearly) now lives with the offline-rest formula in energy.js as
// Energy.OFFLINE_FULL_REST_MS.

// Chest tiers are not rolled: a chest's tier is its tile's QUOTA SEAT —
// worldgen.js seedChestTiers stamps `tierSeed` on each tile's best-ranked
// POIs (a small pyramid of T5..T2 seats; everything else T1), read by
// loot.js › chestTier (chestBaseTier; an unseeded chest is the unstamped T2).
// It rises one tier per CHEST_TIER_DEPTH_STEP cave levels down for the POI's
// underground mirrors (worldgen.js caveChestsFrom; capped by chestTierMaxFor;
// lowtier street furniture never goes down, loot.js chestMirrorsUnderground)
// and one for a zone's nexus. That tier — the look and gem render.js draws from it, and the
// chestTierMod curve in rarity.js the loot rolls on — is the WORLD's: every
// player sees, and is paid by, the same chest on the same street (CLAUDE.md
// "Every player sees the SAME generated world"). Home decides nothing about
// it (the old Home rings are gone). Only the roll
// itself is random.


// Relic slots the spawn treasure chest (see _placeStarterRelicChest) can hand
// out. Every one of these ships art in the `1. Wood` tier folder, which is what
// makes a WOODEN relic of it drawable. Unique jewelry is carried inventory,
// not gear, so it never enters this starter-slot table. Audited against the
// shipped PNGs in test/node/starter_relic.test.js.
const STARTER_RELIC_SLOTS = ['pickaxe', 'axe', 'hoe', 'fishing_rod', 'watering_can', 'net', 'sword', 'bow', 'staff'];
// Wood — the first rung of MATERIAL_TIERS. The chest is a bootstrap, not a
// jackpot: it makes the player's first swing 2.25× quicker and leaves every finer
// tier to be bought, forged or looted.
const STARTER_RELIC_TIER = 1;

// ── Icon-sheet loading indicator + prewarm ──────────────────────────────────
// Modal item/gear icons are <span>s that CSS-clip a sheet PNG via
// background-image. A sheet that isn't in the browser cache yet paints
// NOTHING for the whole fetch — on a slow line the treasure ceremony opened
// on seconds of blank space where the reward should be. IconNet fixes that
// twice over:
//   1. INDICATOR — renderItemIcon / gearIconHTML tag any icon whose sheet
//      isn't known-loaded with .icon-loading (a soft pulsing plate holding
//      the icon's footprint; CSS in index.html) + data-iconsrc. A single
//      MutationObserver spots those spans as modals insert them, probes the
//      URL with an Image(), and strips the plate from every span showing
//      that sheet the moment it decodes. Probe and background-image share
//      the HTTP cache, so the swap is atomic — no double fetch.
//   2. PREWARM — a few seconds after boot (deliberately after the map tiles
//      have had first claim on the connection) the shared DOM icon atlas is
//      decoded once, so by the first chest the plate rarely shows. Future
//      sheets not yet packed into it retain the throttled source fallback.
const IconNet = {
  _loaded: new Set(),    // URLs known decoded + cached this session
  _loading: new Map(),   // URL → [afterFns] while a probe is in flight
  ready(url) { return this._loaded.has(url); },
  // Probe `url`; when it settles (load OR error — a 404 must not pulse
  // forever), mark it, clear the placeholder from every current span showing
  // it, then run `after` (the prewarm queue's pump).
  probe(url, after) {
    if (this._loaded.has(url)) { after?.(); return; }
    const waiters = this._loading.get(url);
    if (waiters) { if (after) waiters.push(after); return; }
    this._loading.set(url, after ? [after] : []);
    const img = new Image();
    const settle = () => {
      const fns = this._loading.get(url) || [];
      this._loading.delete(url);
      this._loaded.add(url);
      try {
        document.querySelectorAll('.px-icon.icon-loading').forEach((el) => {
          if (el.dataset.iconsrc === url) el.classList.remove('icon-loading');
        });
      } catch (_) { /* headless / detached DOM */ }
      for (const fn of fns) fn();
    };
    img.onload = settle;
    img.onerror = settle;
    img.src = url;
  },
  // Watch the whole document for freshly inserted pending icons — modals are
  // built as HTML strings in a dozen call sites, so one observer here beats
  // a scan call in every one of them. Modals appear a few times a minute at
  // most; the per-mutation work is a matches/querySelectorAll pair.
  observe() {
    if (this._obs || typeof MutationObserver === 'undefined' || !document.body) return;
    this._obs = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (!n || n.nodeType !== 1) continue;
          const els = n.matches?.('.px-icon[data-iconsrc]')
            ? [n]
            : (n.querySelectorAll ? n.querySelectorAll('.px-icon[data-iconsrc]') : []);
          for (const el of els) {
            const url = el.dataset.iconsrc;
            if (this._loaded.has(url)) el.classList.remove('icon-loading');
            else this.probe(url);
          }
        }
      }
    });
    this._obs.observe(document.body, { childList: true, subtree: true });
  },
  // Trickle a URL list into the cache, two fetches in flight at a time so a
  // burst of ~60 requests can't compete with tile loads or gameplay.
  prewarm(urls) {
    const queue = urls.filter((u) => u && !this._loaded.has(u) && !this._loading.has(u));
    let idx = 0, active = 0;
    const pump = () => {
      while (active < 2 && idx < queue.length) {
        active++;
        this.probe(queue[idx++], () => { active--; pump(); });
      }
    };
    pump();
  },
};
if (typeof document !== 'undefined' && document.body) IconNet.observe();

// Large-portrait badges (renderItemIcon) reuse the yield's DialogItemArt
// painting, but those sheets are opaque black tiles. One canvas pass per item
// keys out the black that touches the tile edge, so only the painting sits on
// the shared base art; the cached data URL is reused for every later dialog.
const DialogBadgeArt = {
  _urls: new Map(),      // sheet#frame → data URL, or null while it decodes
  url(entry) {
    const key = `${entry.sheet}#${entry.frame}`;
    if (this._urls.has(key)) return this._urls.get(key);
    this._urls.set(key, null);
    const img = new Image();
    img.onload = () => {
      const url = this._key(img, entry);
      this._urls.set(key, url);
      document.querySelectorAll('[data-badge-art]').forEach((el) => {
        if (el.dataset.badgeArt === key) el.style.backgroundImage = `url('${url}')`;
      });
    };
    img.src = entry.sheet;
    return null;
  },
  _key(img, entry) {
    const cell = DialogItemArt.cell, cols = DialogItemArt.columns;
    const c = document.createElement('canvas');
    c.width = c.height = cell;
    const cx = c.getContext('2d');
    cx.drawImage(img, entry.frame % cols * cell, Math.floor(entry.frame / cols) * cell, cell, cell, 0, 0, cell, cell);
    const data = cx.getImageData(0, 0, cell, cell);
    const px = data.data, seen = new Uint8Array(cell * cell), stack = [];
    const dark = i => px[i * 4] < 24 && px[i * 4 + 1] < 24 && px[i * 4 + 2] < 24;
    for (let i = 0; i < cell; i++) stack.push(i, (cell - 1) * cell + i, i * cell, i * cell + cell - 1);
    while (stack.length) {
      const i = stack.pop();
      if (seen[i] || !dark(i)) continue;
      seen[i] = 1; px[i * 4 + 3] = 0;
      const x = i % cell, y = (i / cell) | 0;
      if (x > 0) stack.push(i - 1); if (x < cell - 1) stack.push(i + 1);
      if (y > 0) stack.push(i - cell); if (y < cell - 1) stack.push(i + cell);
    }
    cx.putImageData(data, 0, 0);
    return c.toDataURL();
  },
};

// ── Item icon sheet table ───────────────────────────────────────────────────
// PNG sheet metadata for renderItemIcon's CSS-clip icons. Module scope so
// IconNet's prewarmer can enumerate every sheet URL (and so the table isn't
// rebuilt on every icon render). Adding a new icon sheet is one entry here
// plus a row in MINERAL_ICON_SHEET (items.js) — a hardcoded if-else here once
// silently fell through to Crops.png for any unknown sheet, so a request like
// { sheet: 'gems', frame: 4 } rendered as rainberry stage 4.
// The memories chip's rule (app.js _buildMemoriesChip). It lives here, not in
// index.html, because the chip is built from JS: the box restates the shared
// top-row chip box (#menu summary, #energy, #money) off the same --hud-chip-*
// variables; body.modal-open dims it with its neighbours.
const MEMORIES_CHIP_CSS = `
#memories {
  box-sizing: border-box; position: relative;
  height: var(--hud-chip-h); padding: 0 6px;
  border: var(--hud-chip-rim) solid var(--chrome-rim); border-radius: 8px;
  display: flex; flex-direction: row; align-items: center; gap: 5px;
  background: var(--chrome-scuff), var(--chrome-panel); color: var(--gold);
  font: 700 14px var(--font-ui);
  text-shadow: 0 1px 0 #000;
  -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px);
  pointer-events: auto; cursor: pointer; user-select: none;
}
#memories .mem-ico { width: 18px; height: 18px; image-rendering: pixelated; pointer-events: none; }
#memories .mem-unspent {
  position: absolute; top: -7px; right: -7px;
  min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box;
  border-radius: 8px; background: var(--gold); color: #3a3322;
  font: 700 10px/16px var(--font-ui); text-align: center; text-shadow: none;
  pointer-events: none;
}
body.modal-open #memories { opacity: 0.25; pointer-events: none; }
`;
// The ROAD chip (_buildRoadChip): the road-repair ladder at a glance — a tiny
// SVG strip of road that IS the progress bar (worn asphalt, repaved from the
// left as metres bank toward the next prize — the CURRENT rung only), with the
// TOTAL road restored in small type under it (Trail.totalMetres through
// Trail.distanceLabel: 1.5km, 26km). Same shared
// chip box as the memories chip beside it.
// Statuses, buffs and timers fill a grid of icon-wide columns at the top.
// The wrapper has no padding or hit area; only the chips take taps.
// CSS owns placement so objectives and changing chip text never move the row.
const STATUS_ROW_CSS = `
#status-row {
  position: fixed;
  top: calc(8px + env(safe-area-inset-top, 0px) + var(--hud-chip-h) + 6px);
  left: calc(var(--phone-left, 0px) + 64px);
  right: calc(var(--phone-right, 0px) + 88px);
  display: grid; grid-template-columns: repeat(auto-fill, minmax(36px, 1fr));
  align-items: start; gap: 4px; padding: 0; margin: 0;
  z-index: 10; pointer-events: none;
}
#status-row[hidden] { display: none; }
#status-row .status-chip {
  min-width: 0; white-space: normal; overflow-wrap: anywhere;
  padding: 3px 2px; border-radius: 6px; pointer-events: none; border: 0; color: inherit;
  font: 700 11px var(--font-ui);
  text-shadow: 0 1px 0 #000;
  box-shadow: 0 1px 2px rgba(0,0,0,0.5);
  box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center;
}
#status-row .status-icon {
  display: block; width: 32px; height: 32px; flex: 0 0 32px;
  background-repeat: no-repeat; image-rendering: pixelated;
}
#status-row .status-time { color: #fff4dc; white-space: nowrap; font-variant-numeric: tabular-nums; }
#status-row button.status-chip { cursor: pointer; pointer-events: auto; }
#status-row :focus-visible { outline: 2px solid #ffe066; outline-offset: -2px; }
body.modal-open #status-row { visibility: hidden; }
body.modal-open #status-row button.status-chip { pointer-events: none; }
body.booting #status-row { visibility: hidden; }
`;
// The held-story badge (_syncStoryBadge): a gold count on the map square's
// top-left corner, seated in game px like a dialog. Hidden under a dialog.
const STORY_BADGE_CSS = `
#story-badge {
  position: absolute; z-index: 8; display: none;
  min-width: 34px; min-height: 34px; padding: 0 8px; box-sizing: border-box;
  border: 2px solid #ffe066; border-radius: 17px;
  background: #3a1f5ae8; color: #ffe066; cursor: pointer;
  font: 700 13px var(--font-ui); text-shadow: 0 1px 0 #000;
  box-shadow: 0 1px 3px rgba(0,0,0,0.6);
  align-items: center; justify-content: center; gap: 4px;
}
body.modal-open #story-badge, body.booting #story-badge { visibility: hidden; }
`;
const ROAD_CHIP_CSS = `
#roadchip {
  box-sizing: border-box; position: relative;
  height: var(--hud-chip-h); padding: 0 5px;
  border: var(--hud-chip-rim) solid var(--ctl-rim); border-radius: 8px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
  background: var(--chrome-scuff), var(--chrome-panel); color: #e8e2d6;
  font: 700 9px var(--font-ui);
  text-shadow: 0 1px 0 #000;
  -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px);
  pointer-events: auto; cursor: pointer; user-select: none;
}
#roadchip svg { display: block; width: 40px; height: 12px; pointer-events: none; }
#roadchip .road-num { line-height: 1; white-space: nowrap; pointer-events: none; opacity: 0.85; }
body.modal-open #roadchip { opacity: 0.25; pointer-events: none; }
`;
// The BOOKS chip (_buildBookChip): the Book pages read so far, as the memories
// chip's twin — the Book's icon and a count (play_tips.js bookPagesRead). A
// tap lists those pages to read again (_showBooksRead); owner's call, Oct
// 2026, so the course is something you can go back to, not a thing that
// scrolls past once.
const BOOK_CHIP_CSS = `
#bookchip {
  box-sizing: border-box; position: relative;
  height: var(--hud-chip-h); padding: 0 6px;
  border: var(--hud-chip-rim) solid var(--chrome-rim); border-radius: 8px;
  display: flex; flex-direction: row; align-items: center; gap: 5px;
  background: var(--chrome-scuff), var(--chrome-panel); color: var(--gold);
  font: 700 14px var(--font-ui);
  text-shadow: 0 1px 0 #000;
  -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px);
  pointer-events: auto; cursor: pointer; user-select: none;
}
#bookchip .book-ico { width: 18px; height: 18px; image-rendering: pixelated; pointer-events: none; }
body.modal-open #bookchip { opacity: 0.25; pointer-events: none; }
`;
// The strip itself: a worn band with a dim broken centre line, and over it the
// same road repaved (light band, bright dashes, kerb lines) clipped to the
// fraction done — updateRoadChipDOM moves only the clip rect's width.
const ROAD_CHIP_W = 40;
const ROAD_CHIP_SVG =
  `<svg viewBox="0 0 ${ROAD_CHIP_W} 12" aria-hidden="true">`
  + '<defs><clipPath id="roadchip-clip"><rect class="road-clip" x="0" y="0" width="0" height="12"/></clipPath></defs>'
  + `<rect x="0.5" y="1.5" width="${ROAD_CHIP_W - 1}" height="9" rx="2" fill="#26211a" stroke="#000" stroke-opacity="0.6"/>`
  + `<line x1="3" y1="6" x2="${ROAD_CHIP_W - 3}" y2="6" stroke="#4d4538" stroke-width="1" stroke-dasharray="3 3"/>`
  + '<g clip-path="url(#roadchip-clip)">'
  +   `<rect x="0.5" y="1.5" width="${ROAD_CHIP_W - 1}" height="9" rx="2" fill="#7a7160"/>`
  +   `<line x1="1" y1="2.5" x2="${ROAD_CHIP_W - 1}" y2="2.5" stroke="#e8e2d6" stroke-opacity="0.7" stroke-width="1"/>`
  +   `<line x1="1" y1="9.5" x2="${ROAD_CHIP_W - 1}" y2="9.5" stroke="#e8e2d6" stroke-opacity="0.7" stroke-width="1"/>`
  +   `<line x1="3" y1="6" x2="${ROAD_CHIP_W - 3}" y2="6" stroke="#fff6d8" stroke-width="1.2" stroke-dasharray="3 3"/>`
  + '</g></svg>';

const ICON_SHEETS = {
  street_decor_white_flower: { url: 'assets/StreetDecorations/white_flower.png', cols: 1, srcW: 16, srcH: 16 },
  street_decor_yellow_flowers: { url: 'assets/StreetDecorations/yellow_flowers.png', cols: 1, srcW: 16, srcH: 16 },
  street_decor_golden_flowers: { url: 'assets/StreetDecorations/golden_flowers.png', cols: 1, srcW: 16, srcH: 16 },
  street_decor_young_fern: { url: 'assets/StreetDecorations/young_fern.png', cols: 1, srcW: 16, srcH: 16 },
  street_decor_golden_bowl: { url: 'assets/StreetDecorations/golden_bowl.png', cols: 1, srcW: 16, srcH: 16 },
  street_decor_bone_fragments: { url: 'assets/StreetDecorations/bone_fragments.png', cols: 1, srcW: 16, srcH: 16 },

  flint: { url: SelectedWorldAtlas.path, cols: 16, srcW: SelectedWorldAtlas.width, srcH: SelectedWorldAtlas.height, frames: SelectedWorldAtlas.entries.flint.frameRects },
  selected_items: { url: SelectedItemArt.url, cols: SelectedItemArt.cols, srcW: SelectedItemArt.width, srcH: SelectedItemArt.height },
  selected_mushroom: { url: SelectedWorldAtlas.path, cols: 16, srcW: SelectedWorldAtlas.width, srcH: SelectedWorldAtlas.height, frames: SelectedWorldAtlas.entries.selected_mushroom.frameRects },
  selected_longgrass: { url: 'assets/ArtTrials/RogueProps/flora-selected_longgrass.png', cols: 1, srcW: 16, srcH: 16 },
  furniture_icons: { url: 'assets/Objects/Furniture/furniture-icons-16.png', cols: 4, srcW: 64, srcH: 432 },
  giant_mushroom: { url: 'assets/Icons/Items/GiantMushroom.png', cols: 1, srcW: 16, srcH: 16 },
  icon_lantern: { url: 'assets/Icons/Items/Lantern.png', cols: 1, srcW: 16, srcH: 16 },
  icon_field_scope: { url: 'assets/Icons/Items/field_scope.png', cols: 1, srcW: 16, srcH: 16 },
  icon_compass: { url: 'assets/Icons/Items/compass.png', cols: 1, srcW: 16, srcH: 16 },
  icon_orb: { url: 'assets/Icons/Items/orb.png', cols: 1, srcW: 16, srcH: 16 },
  icon_goblet: { url: 'assets/Icons/Items/goblet.png', cols: 1, srcW: 16, srcH: 16 },
  icon_commerce_key: { url: 'assets/Icons/Items/commerce_key.png', cols: 1, srcW: 16, srcH: 16 },
  icon_lucky_key: { url: 'assets/Icons/Items/lucky_key.png', cols: 1, srcW: 16, srcH: 16 },
  icon_wood_shield: { url: 'assets/Icons/Items/wood_shield.png', cols: 1, srcW: 16, srcH: 16 },
  icon_metal_shield: { url: 'assets/Icons/Items/metal_shield.png', cols: 1, srcW: 16, srcH: 16 },
  icon_gold_shield: { url: 'assets/Icons/Items/gold_shield.png', cols: 1, srcW: 16, srcH: 16 },
  icon_smiths_guild_badge: { url: 'assets/Icons/Items/smiths_guild_badge.png', cols: 1, srcW: 16, srcH: 16 },
  icon_marketeers_guild_badge: { url: 'assets/Icons/Items/marketeers_guild_badge.png', cols: 1, srcW: 16, srcH: 16 },
  icon_traders_guild_badge: { url: 'assets/Icons/Items/traders_guild_badge.png', cols: 1, srcW: 16, srcH: 16 },

  crops:       { url: 'assets/Objects/Approved/crops.png',                       cols: 9,  srcW: 144, srcH: 256 },
  springcrops: { url: 'assets/Objects/Approved/springcrops.png',                cols: 14, srcW: 224, srcH: 128 },
  gems:        { url: 'assets/Icons/RPG icons/Extras/Gemstones.png',    cols: 7,  srcW: 112, srcH: 64  },
  icon_flint_shard:   { url: 'assets/Icons/RPG icons/Extras/Coal.png',         cols: 2,  srcW: 32,  srcH: 32  },
  // Bars + ores — 256×64, 16 cols × 4 rows of 16×16. Row 0 left-to-right
  // is the bar tier ladder: copper, iron, gold, platinum, crimson, frost
  // (frames 0..5). MINERAL_ICON_SHEET maps each bar id to its frame.
  // Without this entry, every bar fell through to crops.png frame 0 and
  // rendered as a grass sprout in smith trade modals.
  bars:        { url: 'assets/Icons/RPG icons/Extras/Bars and ores.png', cols: 16, srcW: 256, srcH: 64 },
  // Animal produce — 32×16 (2 frames). frame 0 = standalone item.
  icon_egg:    { url: 'assets/Icons/Food Icons/Chicken Egg.png',        cols: 2,  srcW: 32,  srcH: 16  },
  icon_milk:   { url: 'assets/Icons/Food Icons/Small Cow Milk.png',     cols: 2,  srcW: 32,  srcH: 16  },
  // Orchard fruit — 32×16 each (frame 0 = whole fruit).
  icon_apple:   { url: 'assets/Icons/Food Icons/Apple.png',             cols: 2,  srcW: 32,  srcH: 16  },
  icon_cherry:  { url: 'assets/Icons/Food Icons/Cherry.png',            cols: 2,  srcW: 32,  srcH: 16  },
  icon_worldpeach:   { url: 'assets/Icons/Food Icons/Peach.png',             cols: 2,  srcW: 32,  srcH: 16  },
  icon_mango:   { url: 'assets/Icons/Food Icons/Mango.png',             cols: 2,  srcW: 32,  srcH: 16  },
  icon_apricot: { url: 'assets/Icons/Food Icons/Apricot.png',           cols: 2,  srcW: 32,  srcH: 16  },
  icon_banana:  { url: 'assets/Icons/Food Icons/Banana.png',            cols: 2,  srcW: 32,  srcH: 16  },
  icon_orange:  { url: 'assets/Icons/Food Icons/Orange.png',            cols: 2,  srcW: 32,  srcH: 16  },
  icon_coconut: { url: 'assets/Icons/Food Icons/Coconut.png',           cols: 2,  srcW: 32,  srcH: 16  },
  // Fish — 64×16 (4 frames). No dedicated minnow art — reuse the
  // smallmouth bass icon (same family, just smaller fiction).
  icon_minnow:     { url: 'assets/Icons/Fish/Sea/Smallmouth Bass.png',    cols: 4, srcW: 64, srcH: 16 },
  icon_bass:       { url: 'assets/Icons/Fish/River/Large Mouth Bass.png', cols: 4, srcW: 64, srcH: 16 },
  icon_trout:      { url: 'assets/Icons/Fish/River/Tiger Trout.png',      cols: 4, srcW: 64, srcH: 16 },
  icon_salmon:     { url: 'assets/Icons/Fish/Sea/Salmon.png',             cols: 4, srcW: 64, srcH: 16 },
  icon_goldenfish: { url: 'assets/Icons/Fish/River/Golden Fish.png',      cols: 4, srcW: 64, srcH: 16 },
  // The sewer's own catch — generated 16×16 single frames.
  icon_blind_cavefish: { url: 'assets/Icons/Fish/Sewer/Blind Cavefish.png', cols: 1, srcW: 16, srcH: 16 },
  icon_sewer_eel:      { url: 'assets/Icons/Fish/Sewer/Sewer Eel.png',      cols: 1, srcW: 16, srcH: 16 },
  // Consumables + wilderness drops.
  icon_thunder_scroll: { url: 'assets/Icons/Items/ThunderScroll.png', cols: 1, srcW: 16, srcH: 16 },
  icon_raven_scroll: { url: 'assets/Icons/Items/RavenScroll.png', cols: 1, srcW: 16, srcH: 16 },
  icon_wind_scroll: { url: 'assets/Icons/Items/WindScroll.png', cols: 1, srcW: 16, srcH: 16 },
  icon_moonbeam_scroll: { url: 'assets/Icons/Items/MoonbeamScroll.png', cols: 1, srcW: 16, srcH: 16 },
  // The serpent idols, one per tier: tools/build_serpent_idol_icons.cjs paints
  // them from SerpentIdol.png in each rung's palette (EnemyRoster.SERPENT_TIERS).
  icon_wood_serpent_idol: { url: 'assets/Icons/Items/SerpentIdolWood.png', cols: 1, srcW: 16, srcH: 16 },
  icon_copper_serpent_idol: { url: 'assets/Icons/Items/SerpentIdolCopper.png', cols: 1, srcW: 16, srcH: 16 },
  icon_iron_serpent_idol: { url: 'assets/Icons/Items/SerpentIdolIron.png', cols: 1, srcW: 16, srcH: 16 },
  icon_gold_serpent_idol: { url: 'assets/Icons/Items/SerpentIdolGold.png', cols: 1, srcW: 16, srcH: 16 },
  icon_platinum_serpent_idol: { url: 'assets/Icons/Items/SerpentIdolPlatinum.png', cols: 1, srcW: 16, srcH: 16 },
  icon_crimson_serpent_idol: { url: 'assets/Icons/Items/SerpentIdolCrimson.png', cols: 1, srcW: 16, srcH: 16 },
  icon_frost_serpent_idol: { url: 'assets/Icons/Items/SerpentIdolFrost.png', cols: 1, srcW: 16, srcH: 16 },
  icon_bones_scroll: { url: 'assets/Icons/Items/SkeletonScroll.png', cols: 1, srcW: 16, srcH: 16 },
  icon_grip_potion: { url: 'assets/Icons/Items/GripPotion.png', cols: 1, srcW: 16, srcH: 16 },
  icon_wraith_scroll: { url: 'assets/Icons/Items/WraithScroll.png', cols: 1, srcW: 16, srcH: 16 },
  icon_sugar_potion:     { url: 'assets/Icons/Items/Honey.png',                      cols: 1,  srcW: 16,  srcH: 16 },
  icon_magic_hammer: { url: 'assets/Icons/Items/MagicHammer.png',             cols: 1,  srcW: 16,  srcH: 16 },
  // The wands, one 16px cell each (items.js WAND_SPEC `frame`).
  icon_wands:    { url: 'assets/Icons/Items/Wands.png',                     cols: 7,  srcW: 112, srcH: 16 },
  icon_book:     { url: 'assets/Icons/RPG icons/Extras/Books.png',           cols: 15, srcW: 240, srcH: 64 },
  // Potion of Reach — single 16×16 glowing-flask icon (hand-drawn).
  icon_potion:   { url: 'assets/Icons/Items/Potion_light.png?v=1',           cols: 1,  srcW: 16,  srcH: 16 },
  // Flask-style potions sheet (Potions.png): 5 cols × 7 rows of 16×16.
  // Row 2: frame 11=green (healing), 12=red (speed), 13=purple (shield).
  icon_potions:  { url: 'assets/Icons/Items/Potions.png?v=1',                cols: 5,  srcW: 80,  srcH: 112 },
  icon_rings:    { url: 'assets/Icons/RPG icons/Extras/Rings.png',        cols: 6,  srcW: 96,  srcH: 64 },
  icon_amulets:  { url: 'assets/Icons/RPG icons/Extras/Amulet.png',       cols: 6,  srcW: 96,  srcH: 64 },
  icon_throwing_spear:    { url: 'assets/Icons/Items/Spear.png', cols: 2, srcW: 32, srcH: 16 },
  icon_javelin:  { url: 'assets/Icons/Items/Spear.png', cols: 2, srcW: 32, srcH: 16 },
  // Rope — single 16×16 coiled-rope icon (hand-drawn, like the honey jar).
  icon_progression: { url: 'assets/Objects/Progression/icons.png', cols: 2, srcW: 32, srcH: 16 },
  icon_rope:     { url: 'assets/Icons/Items/Rope.png',                       cols: 1,  srcW: 16,  srcH: 16 },
  // Torch — single 16×16 stick-and-flame icon (hand-drawn, like the rope).
  icon_torch:    { url: 'assets/Icons/Items/Torch.png',                      cols: 1,  srcW: 16,  srcH: 16 },
  icon_kit:      { url: 'assets/Icons/Items/TrapDisarmKit.png',             cols: 1,  srcW: 16, srcH: 16 },
  icon_barricade: { url: 'assets/Objects/Approved/barricade.png', cols: 1, srcW: 24, srcH: 24 },
  icon_magic_trap: { url: 'assets/Icons/Items/MagicTrap.png',                cols: 1,  srcW: 16, srcH: 16 },
  icon_meat:     { url: 'assets/Icons/Food Icons/Beef.png',                  cols: 2,  srcW: 32,  srcH: 32 },
  // The campfire's dishes — one 16px frame per items.js COOKED_FOODS row,
  // baked from each raw icon by tools/cook_icons.js (ImageMagick).
  icon_cooked:   { url: 'assets/Icons/Food Icons/Cooked.png',
    cols: Object.keys(COOKED_FOODS).length, srcW: 16 * Object.keys(COOKED_FOODS).length, srcH: 16 },
  icon_pelt:     { url: 'assets/Icons/Food Icons/Black rabbit Fur.png',      cols: 2,  srcW: 32,  srcH: 16 },
  icon_feather:  { url: 'assets/Icons/RPG icons/Extras/Chicken feather.png', cols: 9,  srcW: 144, srcH: 32 },
  // Beach pickup — 72×96 = 3×4 of 24×24, only the top row shell art (see
  // CROP_SPRITE.shell). Frame 0 is the canonical cowrie, the inventory icon.
  shell_sheet:   { url: 'assets/Icons/Fish/Sea/Creatures/Shell-24.png',         cols: 3,  srcW: 72,  srcH: 96 },
  // Same rustic prop sheet as the map: grass frame 10, mushroom frame 35.
  // Other frames retain their existing art.
  props:         { url: 'assets/Objects/Approved/props.png',               cols: 22, srcW: 352, srcH: 192 },
  petnip:        { url: 'assets/Objects/Handmade/petnip.png',              cols: 1,  srcW: 16,  srcH: 16 },
  // 7_Pickup_Items — 224×160, 14×10 of 16×16. Frame 88 (row 6 col 4)
  // is the brown leather boot used as the fishing-junk inventory icon.
  pickup:        { url: 'assets/Objects/Pickup_Items.png',                   cols: 14, srcW: 224, srcH: 160 },
  // wood — 48×16, 3 frames. MINERAL_ICON_SHEET.wood points here. In
  // practice wood always renders via the baked ITEM_DATA_URLS snapshot
  // (which alpha-keys the white bg), so this entry is a fallback: if the
  // bake ever fails it renders wood (white bg and all) instead of
  // silently falling through to SHEETS.crops → a grass sprout.
  wood:          { url: 'assets/Objects/Wilderness/wood.png',                cols: 3,  srcW: 48,  srcH: 16 },
};

// Keep item bars, offers and tooltips on the same opt-in sheets as the map.
if (typeof RogueObjects !== 'undefined') RogueObjects.installIcons(ICON_SHEETS);

// BEGIN GENERATED DOM ICON ATLAS
// Regenerate with node tools/build-dom-icon-atlas.cjs; original sheets remain the art source.
const DOM_ICON_ATLAS = {
  "url": "assets/Icons/dom-atlas.png?v=7f02d05a",
  "width": 1024,
  "height": 1196,
  "rects": {
    "assets/ArtTrials/RogueProps/flora-selected_longgrass.png": [0, 0, 16, 16],
    "assets/Icons/AltWeapons/1/Dagger.png": [16, 0, 32, 16],
    "assets/Icons/AltWeapons/1/Lance.png": [48, 0, 32, 16],
    "assets/Icons/AltWeapons/1/Musket.png": [80, 0, 32, 16],
    "assets/Icons/AltWeapons/3/Dagger.png": [112, 0, 32, 16],
    "assets/Icons/AltWeapons/3/Lance.png": [144, 0, 32, 16],
    "assets/Icons/AltWeapons/3/Musket.png": [176, 0, 32, 16],
    "assets/Icons/AltWeapons/5/Dagger.png": [208, 0, 32, 16],
    "assets/Icons/AltWeapons/5/Lance.png": [240, 0, 32, 16],
    "assets/Icons/AltWeapons/5/Musket.png": [272, 0, 32, 16],
    "assets/Icons/Fish/River/Golden Fish.png": [304, 0, 64, 16],
    "assets/Icons/Fish/River/Large Mouth Bass.png": [368, 0, 64, 16],
    "assets/Icons/Fish/River/Tiger Trout.png": [432, 0, 64, 16],
    "assets/Icons/Fish/Sea/Creatures/Shell-24.png": [496, 0, 72, 96],
    "assets/Icons/Fish/Sea/Salmon.png": [568, 0, 64, 16],
    "assets/Icons/Fish/Sea/Smallmouth Bass.png": [632, 0, 64, 16],
    "assets/Icons/Fish/Sewer/Blind Cavefish.png": [696, 0, 16, 16],
    "assets/Icons/Fish/Sewer/Sewer Eel.png": [712, 0, 16, 16],
    "assets/Icons/Food Icons/Apple.png": [728, 0, 32, 16],
    "assets/Icons/Food Icons/Apricot.png": [760, 0, 32, 16],
    "assets/Icons/Food Icons/Banana.png": [792, 0, 32, 16],
    "assets/Icons/Food Icons/Beef.png": [824, 0, 32, 32],
    "assets/Icons/Food Icons/Black rabbit Fur.png": [856, 0, 32, 16],
    "assets/Icons/Food Icons/Cherry.png": [888, 0, 32, 16],
    "assets/Icons/Food Icons/Chicken Egg.png": [920, 0, 32, 16],
    "assets/Icons/Food Icons/Coconut.png": [952, 0, 32, 16],
    "assets/Icons/Food Icons/Cooked.png": [0, 96, 176, 16],
    "assets/Icons/Food Icons/Mango.png": [176, 96, 32, 16],
    "assets/Icons/Food Icons/Orange.png": [208, 96, 32, 16],
    "assets/Icons/Food Icons/Peach.png": [240, 96, 32, 16],
    "assets/Icons/Food Icons/Small Cow Milk.png": [272, 96, 32, 16],
    "assets/Icons/Items/GiantMushroom.png": [304, 96, 16, 16],
    "assets/Icons/Items/GripPotion.png": [320, 96, 16, 16],
    "assets/Icons/Items/Honey.png": [336, 96, 16, 16],
    "assets/Icons/Items/Lantern.png": [352, 96, 16, 16],
    "assets/Icons/Items/MagicHammer.png": [368, 96, 16, 16],
    "assets/Icons/Items/MagicTrap.png": [384, 96, 16, 16],
    "assets/Icons/Items/MoonbeamScroll.png": [400, 96, 16, 16],
    "assets/Icons/Items/Potion_light.png": [416, 96, 16, 16],
    "assets/Icons/Items/Potions.png": [432, 96, 80, 112],
    "assets/Icons/Items/RavenScroll.png": [512, 96, 16, 16],
    "assets/Icons/Items/Rope.png": [528, 96, 16, 16],
    "assets/Icons/Items/SerpentIdolCopper.png": [544, 96, 16, 16],
    "assets/Icons/Items/SerpentIdolCrimson.png": [560, 96, 16, 16],
    "assets/Icons/Items/SerpentIdolFrost.png": [576, 96, 16, 16],
    "assets/Icons/Items/SerpentIdolGold.png": [592, 96, 16, 16],
    "assets/Icons/Items/SerpentIdolIron.png": [608, 96, 16, 16],
    "assets/Icons/Items/SerpentIdolPlatinum.png": [624, 96, 16, 16],
    "assets/Icons/Items/SerpentIdolWood.png": [640, 96, 16, 16],
    "assets/Icons/Items/SkeletonScroll.png": [656, 96, 16, 16],
    "assets/Icons/Items/Spear.png": [672, 96, 32, 16],
    "assets/Icons/Items/ThunderScroll.png": [704, 96, 16, 16],
    "assets/Icons/Items/Torch.png": [720, 96, 16, 16],
    "assets/Icons/Items/TrapDisarmKit.png": [736, 96, 16, 16],
    "assets/Icons/Items/Wands.png": [752, 96, 112, 16],
    "assets/Icons/Items/WindScroll.png": [864, 96, 16, 16],
    "assets/Icons/Items/WraithScroll.png": [880, 96, 16, 16],
    "assets/Icons/Items/commerce_key.png": [896, 96, 16, 16],
    "assets/Icons/Items/compass.png": [912, 96, 16, 16],
    "assets/Icons/Items/field_scope.png": [928, 96, 16, 16],
    "assets/Icons/Items/goblet.png": [944, 96, 16, 16],
    "assets/Icons/Items/gold_shield.png": [960, 96, 16, 16],
    "assets/Icons/Items/lucky_key.png": [976, 96, 16, 16],
    "assets/Icons/Items/marketeers_guild_badge.png": [992, 96, 16, 16],
    "assets/Icons/Items/metal_shield.png": [1008, 96, 16, 16],
    "assets/Icons/Items/orb.png": [0, 208, 16, 16],
    "assets/Icons/Items/smiths_guild_badge.png": [16, 208, 16, 16],
    "assets/Icons/Items/traders_guild_badge.png": [32, 208, 16, 16],
    "assets/Icons/Items/wood_shield.png": [48, 208, 16, 16],
    "assets/Icons/RPG icons/Extras/Amulet.png": [64, 208, 96, 64],
    "assets/Icons/RPG icons/Extras/Bags.png": [160, 208, 112, 16],
    "assets/Icons/RPG icons/Extras/Bars and ores.png": [272, 208, 256, 64],
    "assets/Icons/RPG icons/Extras/Books.png": [528, 208, 240, 64],
    "assets/Icons/RPG icons/Extras/Bug net.png": [768, 208, 16, 16],
    "assets/Icons/RPG icons/Extras/Chicken feather.png": [784, 208, 144, 32],
    "assets/Icons/RPG icons/Extras/Coal.png": [928, 208, 32, 32],
    "assets/Icons/RPG icons/Extras/Gemstones.png": [0, 272, 112, 64],
    "assets/Icons/RPG icons/Extras/Rings.png": [112, 272, 96, 64],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Axe.png": [208, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Boots.png": [240, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Bow.png": [272, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Bug net.png": [304, 272, 16, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Chestplate.png": [320, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Fishing Rod.png": [352, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Helmet.png": [384, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Hoe.png": [416, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Leggings.png": [448, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Pickaxe.png": [480, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Staff.png": [512, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Sword.png": [544, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/1. Wood/Watering can.png": [576, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Axe.png": [608, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Boots.png": [640, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Bow.png": [672, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Chestplate.png": [704, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Fishing Rod.png": [736, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Helmet.png": [768, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Hoe.png": [800, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Leggings.png": [832, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Pickaxe.png": [864, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Staff.png": [896, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/2. Cooper/Sword.png": [928, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Axe.png": [960, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Boots.png": [992, 272, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Bow.png": [0, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Chestplate.png": [32, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Fishing Rod.png": [64, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Helmet.png": [96, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Hoe.png": [128, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Leggings.png": [160, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Pickaxe.png": [192, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Staff.png": [224, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/3. Iron/Sword.png": [256, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Axe.png": [288, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Boots.png": [320, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Bow.png": [352, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Chestplate.png": [384, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Fishing Rod.png": [416, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Helmet.png": [448, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Hoe.png": [480, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Leggings.png": [512, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Pickaxe.png": [544, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Staff.png": [576, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/4. Gold/Sword.png": [608, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Axe.png": [640, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Boots.png": [672, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Bow.png": [704, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Chestplate.png": [736, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Fishing Rod.png": [768, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Helmet.png": [800, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Hoe.png": [832, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Leggings.png": [864, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Pickaxe.png": [896, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Staff.png": [928, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/5. Platinum/Sword.png": [960, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Axe.png": [992, 336, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Boots.png": [0, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Bow.png": [32, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Chestplate.png": [64, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Fishing Rod.png": [96, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Helmet.png": [128, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Hoe.png": [160, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Leggings.png": [192, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Pickaxe.png": [224, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Staff.png": [256, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/6. Crimson/Sword.png": [288, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Axe.png": [320, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Boots.png": [352, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Bow.png": [384, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Chestplate.png": [416, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Fishing Rod.png": [448, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Helmet.png": [480, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Hoe.png": [512, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Leggings.png": [544, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Pickaxe.png": [576, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Staff.png": [608, 352, 32, 16],
    "assets/Icons/RPG icons/Weapons and Armor/7. Frost/Sword.png": [640, 352, 32, 16],
    "assets/Icons/SelectedItems/items.png": [672, 352, 128, 112],
    "assets/Objects/Approved/barricade.png": [800, 352, 24, 24],
    "assets/Objects/Approved/crops.png": [824, 352, 144, 256],
    "assets/Objects/Approved/props.png": [0, 608, 352, 192],
    "assets/Objects/Approved/springcrops.png": [352, 608, 224, 128],
    "assets/Objects/Furniture/furniture-icons-16.png": [576, 608, 64, 432],
    "assets/Objects/Handmade/petnip.png": [640, 608, 16, 16],
    "assets/Objects/Pickup_Items.png": [656, 608, 224, 160],
    "assets/Objects/Progression/icons.png": [880, 608, 32, 16],
    "assets/Objects/SelectedWorld/world.png": [0, 1040, 256, 156],
    "assets/Objects/Wilderness/wood.png": [256, 1040, 48, 16],
    "assets/StreetDecorations/bone_fragments.png": [304, 1040, 16, 16],
    "assets/StreetDecorations/golden_bowl.png": [320, 1040, 16, 16],
    "assets/StreetDecorations/golden_flowers.png": [336, 1040, 16, 16],
    "assets/StreetDecorations/white_flower.png": [352, 1040, 16, 16],
    "assets/StreetDecorations/yellow_flowers.png": [368, 1040, 16, 16],
    "assets/StreetDecorations/young_fern.png": [384, 1040, 16, 16]
  }
};
// END GENERATED DOM ICON ATLAS

// Original sheet coordinates stay authoritative for every frame. Missing/new
// sheets fall back to their source until the generated atlas is rebuilt.
function domIconSheet(url, width, height) {
  const rect = DOM_ICON_ATLAS.rects[url.split('?')[0]];
  return rect ? { url: DOM_ICON_ATLAS.url, width: DOM_ICON_ATLAS.width,
    height: DOM_ICON_ATLAS.height, x: rect[0], y: rect[1] }
    : { url, width, height, x: 0, y: 0 };
}

class MapScene extends Phaser.Scene {
  constructor() { super('map'); }

  preload() {
    this._endPreload = window.__boot?.begin('phaser preload (asset fetches)');
    // Boot loading overlay (index.html #bootload). Asset fetches are the long
    // pole of a cold boot, so the Phaser loader's own progress drives the bar:
    // 0→0.85 here, 0.9 as create() builds the world, 1 on the first update()
    // frame (which fades the overlay out and hands off to the in-world
    // unmapped-tile shimmer for whatever tiles are still loading).
    const bootAssetProgress = (p) => window.__bootStatus?.(p * 0.85, 'Unpacking supplies…');
    this.load.on('progress', bootAssetProgress);
    // Deferred creature art reuses this loader after create(). Its progress
    // must not replace the map-loading caption or move the boot bar backward.
    this.load.once('complete', () => this.load.off('progress', bootAssetProgress));
    // EVERY texture comes from the ASSETS catalog (assets.js) — the character,
    // the world sprites, the creature sheets, the icons. Nothing is loaded by
    // hand here: Phaser's loader keeps the FIRST config queued for a key, so a
    // manual load.spritesheet here shadowed the catalog's framing (the chicken
    // rendered as four when it did), and a duplicate registered every onLoad
    // handler twice. Add a texture to assets.js, not here. Without this loop
    // every reference in render.js / renderItemIcon falls back to the
    // __MISSING texture — visible as broken grey blocks for deer / rabbit
    // / mineralrock / etc., and item icons that should be sprites silently
    // resolve to Crops.png frame 0.
    if (typeof ASSETS !== 'undefined') {
      for (const [key, asset] of Object.entries(ASSETS)) {
        if (!asset.deferred) this._queueAsset(key);
      }
    }
    // ONE RETRY PER FAILED ASSET. A cold boot fetches the whole catalog at
    // once — and right after a deploy the service worker's new shell cache is
    // empty, so every sheet goes to the network in one burst. A single request
    // that dies there comes back as the worker's 504, and a sheet that never
    // loaded is not just a grey block: an animation built from it has NO
    // FRAMES, and playing it throws in Phaser's getFirstTick ("undefined is
    // not an object (evaluating 't.currentFrame.duration')" — the whole boot
    // dies on the player's idle-down). So a failed catalog file is queued
    // again, once, with a cache-busting query so it cannot be answered by the
    // same failed lookup. The key (and so the filecomplete-* onLoad hook, and
    // everything that draws by it) is unchanged. create() still guards the
    // animations against a sheet that fails twice (_createAnim).
    const retried = new Set();
    this.load.on('loaderror', (file) => {
      const a = typeof ASSETS !== 'undefined' ? ASSETS[file.key] : null;
      if (!a || retried.has(file.key)) return;
      retried.add(file.key);
      const url = a.path + (a.path.includes('?') ? '&' : '?') + 'retry=1';
      console.warn(`asset ${file.key} failed to load; retrying once`);
      if (a.kind === 'spritesheet') {
        this.load.spritesheet(file.key, url, { frameWidth: a.frameWidth, frameHeight: a.frameHeight });
      } else if (a.kind === 'image') {
        this.load.image(file.key, url);
      }
    });
    // Relic / armor icons (7 tiers × 7 slots + extras) are NOT preloaded — they
    // only ever appear inside DOM modals via `<img src="${gearAssetPath(...)}">`,
    // so the browser fetches each one on demand and caches it. Eagerly loading
    // ~50 PNGs at startup blocked the splash screen for several seconds.

    // Phaser starts its queued asset requests when preload() returns. Start the
    // centre tile now, so its fetch/decode/rasterize overlaps those requests
    // and create() instead of beginning after both have finished. The later
    // ensureTilesAround pass still owns the loading overlay and spawn work; it
    // consumes this exact promise through SceneGeo._loadTileEntry.
    this._kickBootTile?.();
  }

  _kickBootTile() {
    // The sandbox installs its authored 3×3 in create(), before ordinary tile
    // loading. Starting a real tile here would claim its centre first. Browser
    // tests likewise keep preload free of network work and exercise the normal
    // ensureTilesAround path after their fixtures are installed.
    if (window.__TEST_MODE || (typeof Sandbox !== 'undefined' && Sandbox.detect())) return;
    let bootSave = null;
    try { bootSave = (typeof loadSave === 'function') ? loadSave() : null; } catch (_) {}
    const depth = bootSave?.depth || 0;
    const { x: tx, y: ty } = WorldGen.tileXYForLonLat(START_LON, START_LAT);
    // loadTile reads the active depth at call time. create() repeats this from
    // its normalized save before any spawn pass, so the early build and the
    // live scene always point at the same per-depth cache.
    WorldGen.setDepth(depth);
    const promise = WorldGen.loadTile(tx, ty, START_LAT, { bootPriority: true });
    this._bootTileKick = { tx, ty, depth, promise };
    // Surface loadTile returns its in-flight entry immediately; observe that
    // entry's eventual failure now so a fast network error cannot become an
    // unhandled rejection before create() attaches the ordinary tile pass.
    // The stored promises remain rejected for SceneGeo's retry classification.
    promise.then((entry) => {
      if (entry?.status === 'loading' && entry.promise) entry.promise.catch(() => {});
    }, () => {});
  }

  _queueAsset(key) {
    const asset = ASSETS[key];
    if (!asset || asset.kind === 'atlas-alias' || this.textures.exists(key)) return;
    if (asset.onLoad) {
      this.load.once(`filecomplete-${asset.kind}-${key}`, () => asset.onLoad(this));
    }
    if (asset.kind === 'spritesheet') {
      this.load.spritesheet(key, asset.path, { frameWidth: asset.frameWidth, frameHeight: asset.frameHeight });
    } else if (asset.kind === 'image') {
      this.load.image(key, asset.path);
    }
  }

  // Optional art joins the existing loader and its one-retry policy. Keep the
  // current appearance until the texture and its onLoad processing are ready.
  _ensureAsset(key) {
    if (this.textures.exists(key)) return true;
    const asset = ASSETS[key];
    if (!asset?.deferred) return false;
    this._requestedAssets ||= new Set();
    if (!this._requestedAssets.has(key)) {
      this._requestedAssets.add(key);
      this._queueAsset(key);
      this.load.start();
    }
    return false;
  }

  // Has this save written anything into the world yet? Each of these is a
  // coordinate in the origin's own metre frame (metres = z=14 px × mPerPx,
  // and mPerPx is fixed at the origin's latitude), so the moment one exists
  // the origin is load bearing and can no longer move under it.
  _worldPlaced() {
    const sv = this.save;
    // PROVISIONAL_ORIGIN_KEYS are deliberately NOT in this list: they are the
    // starter kit the pre-capture passes lay down, all of it re-derived at the
    // new origin after the reload. Counting them let the safety net disarm the
    // capture it had just stayed armed for — see PROVISIONAL_ORIGIN_KEYS.
    //
    // What IS here is what the PLAYER committed: a Home adopted onto a real
    // house (or a trailer dropped under them — both need a GPS fix, so they
    // can only exist once capture has already resolved), and ground they have
    // tilled or planted, which is stored as cells in this origin's own frame.
    return !!(sv.starterShopId || sv.starterTrailer
      || (sv.tilled && sv.tilled.length) || (sv.planted && sv.planted.length));
  }

  // === HUD help ===
  // (Tile loading lives in scene_geo.js › ensureTilesAround.)
  // What the ⚡ chip does when tapped (UX audit §20): "how do I refill this?"
  // is the obvious gesture and it did nothing. Says where energy comes from,
  // and how much this save's armor allows.
  showEnergyHelp() {
    const cur = Math.floor(this.save.energy ?? 0), max = this.getMaxEnergy();
    this.showMessageModal({ kind: 'spirit', title: `Energy · ${cur} / ${max}`, okLabel: 'Got it',
      source: document.getElementById('energy'),
      body: 'Work and spirit walking use energy. Eat or rest to refill it. '
        + 'Each new food you taste permanently adds 1 to your maximum. '
        + 'Armour reduces energy lost to attacks.' });
  }

  // `reason` is the failure as the tile path reported it ("HTTP 504",
  // "Failed to fetch", "offline"), shown in the banner so a report from a
  // phone says WHICH of the three things this banner covers happened — a
  // host that answered, a radio that didn't, or a browser that thinks it is
  // offline — instead of the same seven words for all of them.
  showBanner(on, reason) {
    this.banner.style.display = on ? 'block' : 'none';
    if (on) {
      const why = reason ? String(reason).replace(/^tile \S+ /, '').slice(0, 40) : '';
      this._bannerText = "can't reach the map" + (why ? ` (${why})` : '') + ' — tap to retry';
      this.banner.textContent = this._bannerText;
    }
    // Wire tap-to-retry once: drop the failed tiles so the next ensureTiles
    // refetches them rather than serving the cached failure.
    if (on && !this.banner._retryWired) {
      this.banner._retryWired = true;
      this.banner.addEventListener('click', (e) => {
        e.stopPropagation();
        for (const [k, t] of WorldGen.tileCache) if (t && t.status !== 'ready') WorldGen.tileCache.delete(k);
        this.banner.textContent = 'retrying…';
        this.ensureTilesAround?.().finally?.(() => {
          // The pass's own settle() has already re-run showBanner with the
          // fresh outcome; only restore the text it chose.
          this.banner.textContent = this._bannerText || "can't reach the map — tap to retry";
        });
      });
    }
  }

  playerToWorldCell() {
    // playerM is the LOCAL frame (zero = startWorldM), so it converts through
    // coords.js' local half — same arithmetic, one place. cx / cy are on the
    // tile's OWN grid (its row's cell count).
    const { x: wx, y: wy } = localMetersToTilePx(this, this.playerM.x, this.playerM.y);
    return tilePxToTileCellF(this, wx, wy);
  }

  // The player's absolute cell (coords.js encoding) — what Fog, _popEnergy and
  // every save key take. Never pc.tx * N + floor(pc.cx) by hand: N is per row.
  playerAbsCell() {
    const pc = this.playerToWorldCell();
    return tileCellToAbs(this, pc.tx, pc.ty, Math.floor(pc.cx), Math.floor(pc.cy));
  }

  // Fog's view of the per-row grid (fog.js stays WorldGen-free).
  _fogGeom() {
    return {
      rowCells: (ty) => rowCells(this, ty),
      absToTile: (ax, ay) => absCellToTile(this, ax, ay),
      offset: (ax, ay, dx, dy) => absCellOffset(this, ax, ay, dx, dy),
    };
  }

  // Fog of war — mark the ground under and around the player as explored.
  //
  // Called every frame before drawCells, and free on all but a handful of them:
  // Fog.reveal bails immediately unless the player has changed CELL, which is
  // once per 7 m walked. Only when something is genuinely newly revealed does
  // it touch the save (persistSave already coalesces writes at 500 ms) or move
  // Fog.revision, which is the renderer's dirty gate.
  //
  // Underground has no fog (see the fog pass in render.js), so don't record a
  // cave walk as surface exploration — the cave's cell indices are the SURFACE
  // ones, and revealing them would hand the player the map above them.
  _revealFog() {
    if (this.depth !== 0) return;
    const { cellIX: ix, cellIY: iy } = this.playerAbsCell();
    if (!Fog.reveal(ix, iy)) return;
    // Persist on a 10 s throttle, not per revealed cell. Continuous walking
    // reveals a new cell every second or two, and each persistSave lands a
    // full-save JSON.stringify + synchronous localStorage.setItem on the main
    // thread 500 ms later — a per-cell hitch that grew with save size (the
    // fog blobs themselves make the save bigger every tile explored). Fog's
    // in-memory masks are the truth between flushes; the visibilitychange
    // hidden-branch does an unconditional flush so backgrounding/closing the
    // tab never loses more than the walk since the last one, and any OTHER
    // persistSave caller in that window at worst stores fog that's 10 s stale.
    const nowT = performance.now();
    if (this._fogPersistT && nowT - this._fogPersistT < 10000) return;
    this._fogPersistT = nowT;
    Fog.flush(this.save);
    persistSave(this.save);
  }

  // ── Traps ─────────────────────────────────────────────────────────────────
  // Two costs, one cell. Walking onto a HIDDEN trap springs it: it is revealed
  // for good (save.sprungTraps — the only thing about a trap that is ever
  // stored) and takes Traps.STEP_ENERGY in one bite, with the pain effect.
  // Staying on the sprung one bleeds Traps.standEnergyPerS() — faster than any
  // passive rest can refill, so waiting it out is never the answer and stepping
  // off is.
  //
  // THE CAMERA IS NOT THE PLAYER (CLAUDE.md). Both gates read
  // playerToWorldCell() — the feet — never the peek-aware view anchor: a drag
  // must not spring a trap the body is nowhere near, and must not spare the
  // body the one it is standing in.
  //
  // The trap under the player is memoised on the cell key, so the walk of the
  // tile's trap list happens once per cell crossed (about once per 7 m) rather
  // than every frame. The memo is deliberately NOT taken when the tile isn't
  // cached yet — otherwise a trap would be missed for as long as the player
  // stood on the cell they arrived at while it streamed in.
  //
  // A BODY DOES NOT STEP. At zero energy the player has collapsed (CLAUDE.md:
  // NOTHING HUNTS A BODY) — the reach is 0, nothing can be tapped or swung at,
  // and all three ways a foe reaches them refuse to take a point off an empty
  // bar. A snare under one is that same state arriving for a different reason:
  // springing it would spend the trap FOR GOOD (save.sprungTraps is written the
  // instant it fires) on a player it can charge nothing for, and on hard —
  // where only Home lifts the bar off zero — the long walk home would clear
  // every trap it crossed for free. So the whole tick stands down, both costs
  // with it.
  //
  // `Combat.playerDowned`, NOT `isUnnoticed()`: a Shadow Powder hides you from
  // whatever takes an INTEREST in you, and iron jaws take none — a powder must
  // not walk you through a minefield.
  // ── THE STREET UNDER THE FEET ─────────────────────────────────────────────
  // One read per feet-cell change (playerToWorldCell — never the camera
  // anchor): the tile's street marks (StreetVariants.dress) and its MAJOR band
  // (entry.roadClass) say which street this is, and the first entry onto each
  // old trade road or ancient highway tells its story once per save
  // (_storySplashOnce, keyed and painted by the row's `story` stem); a
  // street variant's first entry only marks it met (its painting is a
  // roadsign's Look). A later entry after being off it for
  // STREET_FLASH_GAP_MS gets its map line; a variant's first entry does too. The
  // same cell says whether a Burned Row's tar pit or iron stakes are under
  // the body: `_slowHere`, which _bodyHold reads as the SLOW reason.
  _tickStreetFeet() {
    if ((this.depth || 0) > 0 && typeof UndergroundStories !== 'undefined') UndergroundStories.tick(this);
    if ((this.depth || 0) !== 0 || typeof StreetVariants === 'undefined' || !this.startWorldM) {
      this._slowHere = null;
      this._streetStoryHere = null;
      this._streetSightCodes = null;
      return;
    }
    const pc = this.playerToWorldCell();
    const lix = Math.floor(pc.cx), liy = Math.floor(pc.cy);
    const key = `${pc.tx}_${pc.ty}_${lix}_${liy}`;
    if (key === this._streetFeetKey) return;
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(pc.tx, pc.ty));
    if (!entry || !entry._spawned) { this._slowHere = null; return; }   // retry next frame
    this._streetFeetKey = key;
    this._tickStreetSight();
    const N = entry.cellsPerEdge;
    if (!(N > 0) || lix < 0 || liy < 0 || lix >= N || liy >= N) return;
    const i = liy * N + lix;
    const ps = this.playerScreen ? this.playerScreen() : null;
    const say = (msg) => this.flash(msg, ps ? ps.x : undefined,
      ps ? ps.y - ENERGY_POP_HEAD_PX - 22 : undefined);
    // SLOW: first contact with a patch says so; standing on it again later
    // does too (it is a hazard, not a story).
    const was = this._slowHere;
    this._slowHere = (entry.slowCells && entry.slowCells.get(i)) || null;
    if (this._slowHere === 'stakes') {
      const picked = new Set(this.save.picked || []);
      const standing = (entry.objects || []).some(o => o.kind === 'stakes' && !picked.has(o.id)
        && SpawnOwnership.tileCells(this, entry, o, pc.tx, pc.ty).includes(i));
      if (!standing) this._slowHere = null;
    }
    const fireCell = tileCellToAbs(this, pc.tx, pc.ty, lix, liy);
    const fire = this.save.groundFire?.[GroundFire.key(this.depth || 0, fireCell.cellIX, fireCell.cellIY)];
    if (this._slowHere === 'tar' && fire && !GroundFire.active(fire, Date.now())) this._slowHere = null;
    if (this._slowHere && !was) {
      say(this._slowHere === 'tar' ? 'Tar drags at your feet.' : 'Iron stakes. Slow going.');
    }
    // THE ZONE: an influence zone's CORE under the feet (src/zones.js — the
    // tile's field, one Uint8 read) tells its kind's story once per save, and
    // a later entry gets its map line on the street's gap. It outranks the
    // street's story on the same step (a zone is the rarer place).
    const zone = (typeof Zones !== 'undefined') ? Zones.at(entry, lix, liy) : null;
    const zrow = (zone && Zones.inCore(zone)) ? Zones.ZONE_KINDS[zone.kind] : null;
    if (zrow && zrow.story !== this._zoneStoryHere) {
      this._zoneStoryHere = zrow.story;
      const seenZ = this.save.storySeen && this.save.storySeen[zrow.story];
      if (!seenZ) {
        this._storySplashOnce(zrow.story, { art: zrow.art || zrow.story, title: zrow.title, body: zrow.body });
        return;
      }
      const lastZ = (this._streetFlashAt = this._streetFlashAt || {});
      const nowZ = performance.now();
      if (nowZ - (lastZ[zrow.story] || -Infinity) >= STREET_FLASH_GAP_MS) {
        lastZ[zrow.story] = nowZ;
        say(zrow.flash);
      }
    } else if (!zone) {
      this._zoneStoryHere = null;
    }
    // THE STORY: which street is this?
    const row = StreetVariants.streetStoryAt(entry, lix, liy);
    if (!row) { this._streetStoryHere = null; return; }
    if (row.story === this._streetStoryHere) return;
    this._streetStoryHere = row.story;
    // A street VARIANT's painting waits at a roadsign's Look (StreetVariants
    // .lookStory); its first entry only marks it met and says its line.
    if (StreetVariants.isVariantRow(row)) {
      if (StreetVariants.markMet(this.save, row)) persistSave(this.save);
    } else if (!(this.save.storySeen && this.save.storySeen[row.story])) {
      this._storySplashOnce(row.story, { art: row.art || row.story, title: row.title, body: row.body });
      return;
    }
    const last = (this._streetFlashAt = this._streetFlashAt || {});
    const now = performance.now();
    if (now - (last[row.story] || -Infinity) < STREET_FLASH_GAP_MS) return;
    last[row.story] = now;
    say(row.flash);
  }

  // ── A KNOWN STREET COMES INTO THE LIGHT ──────────────────────────────────
  // Once a variant's story has been told (the feet's first entry, above), a
  // street of that kind entering the reach — the lit radius — pops its map
  // line on the nearest lit cell of it. Edge-triggered per variant code (it
  // must leave the reach to pop again), and on the same per-story
  // STREET_FLASH_GAP_MS clock as the feet's line, so stepping onto it after
  // does not repeat it. Read off the tiles' street marks, one per lit cell.
  _tickStreetSight() {
    const reachM = reachRadiusM(this);
    if (!(reachM > 0)) { this._streetSightCodes = null; return; }
    const p = playerReachCell(this), r = Math.ceil(reachM / this.cellM);
    const nearest = new Map(), t = {};
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const ix = p.cellIX + dx, iy = p.cellIY + dy;
      if (!cellInReach(this, ix, iy)) continue;
      absCellToTile(this, ix, iy, t);
      const entry = WorldGen.tileCache.get(WorldGen.tileKey(t.tx, t.ty));
      const code = entry && entry._spawned && entry.streetMarks ? entry.streetMarks[t.iy * t.n + t.ix] : 0;
      if (!code) continue;
      const d2 = dx * dx + dy * dy, best = nearest.get(code);
      if (!best || d2 < best.d2) nearest.set(code, { ix, iy, d2 });
    }
    const prev = this._streetSightCodes;
    this._streetSightCodes = new Set(nearest.keys());
    if (!prev) return;   // the first look after a load or a descent is not an arrival
    const last = (this._streetFlashAt = this._streetFlashAt || {});
    const now = performance.now();
    for (const [code, at] of nearest) {
      if (prev.has(code)) continue;
      const row = StreetVariants.variantByCode(code);
      if (!row || !row.flash || !(this.save.storySeen && this.save.storySeen[row.story])) continue;
      if (now - (last[row.story] || -Infinity) < STREET_FLASH_GAP_MS) continue;
      last[row.story] = now;
      this.flashAtCell(row.flash, at.ix, at.iy);
    }
  }

  // ── What holds the BODY back from the fix ─────────────────────────────────
  // ONE gate for movement holds and terrain speed caps (read by update()):
  //   pinned — a trap's jaw holds the body still (the `pinned` row of
  //            Conditions.DEFINITIONS, set by _tickTraps).
  //   stun   — a jellyfish sting holds the same body gate for five seconds.
  //   capMS  — the feet are on a Burned Row's tar pit or iron stakes
  //            (_tickStreetFeet's `_slowHere`): the body may advance toward
  //            the target at no more than SLOW_BODY_M_S, so it falls behind
  //            the GPS fix and catches up, on the ordinary follow ramp, once
  //            off the patch. Tap-to-walk, the stick and the keyboard all
  //            move the TARGET, so all of them obey it. No damage, no save.
  //            (A downed body does not walk anyway.)
  _bodyHold() {
    const pinned = Conditions.active(this.save, 'pinned');
    const slow = this._walkHazardSlow ? this._walkHazardSlow() : this._slowHere;
    // An Ember Altar's boon (src/shrines.js 'surefoot') frees the feet like the dragon.
    let capMS = (!pinned && slow && !this._dragonActive
      && !Shrines.leverActive(this.save, 'surefoot')) ? SLOW_BODY_M_S : null;
    for (const c of this._foeBodies || []) {
      const contact = EnemyRoster.get(c.kind)?.contactSlow;
      if (!contact || !Combat.isEnemy(c) || (this.save.caught || []).includes(c.id) || !this.playerM || !this.startWorldM) continue;
      if (Math.hypot(c.x - this.startWorldM.x - this.playerM.x, c.y - this.startWorldM.y - this.playerM.y)
          <= contact.radiusCells * this.cellM) {
        capMS = Math.min(capMS ?? Infinity, WALK_M_S * contact.speedMul);
      }
    }
    const blocked = Conditions.movementBlocked(this.save);
    const balancing = typeof ObstacleStep !== 'undefined' && ObstacleStep.speedMul(this._obstacleStep) < 1;
    return { blocked, capMS, slowed: !blocked && (capMS > 0 || balancing) };

  }

  _tickTraps(dt) {
    if (typeof Traps === 'undefined' || !this.startWorldM || !this.originPx) return;
    // The memo goes down with the tick, so the cell is read fresh the moment
    // the bar lifts: a player revived on top of a hidden trap steps on it then.
    if (Combat.playerDowned(this.save.energy) || Conditions.flying(this.save)) {
      this._trapCellKey = null;
      this._trapHere = null;
      this._trapDrainAccum = 0;
      return;
    }
    const pc = this.playerToWorldCell();
    const lix = Math.floor(pc.cx), liy = Math.floor(pc.cy);
    const key = `${pc.tx}_${pc.ty}_${lix}_${liy}`;
    if (key !== this._trapCellKey) {
      const entry = WorldGen.tileCache.get(WorldGen.tileKey(pc.tx, pc.ty));
      if (!entry || !entry.traps) { this._trapHere = null; return; }   // retry next frame
      this._trapCellKey = key;
      const found = Traps.trapAt(entry, lix, liy);
      // A disarmed trap (Trap Disarm Kit) is gone for good — never bites,
      // never bleeds, and never draws (see render.js). trapAt still finds
      // the record (it's a pure function of the tile), so the disarm has to
      // be checked here rather than removed from entry.traps itself.
      // isTrapDisarmed: a goblin's LAID snare keeps that on the record, not
      // the save (traps.js) — one question for both.
      this._trapHere = (found && Traps.isTrapDisarmed(this.save, found)) ? null : found;
      // Stepping off ends the bleed: no partial second carries to the next trap.
      this._trapDrainAccum = 0;
    }
    const trap = this._trapHere;
    if (!trap) return;
    // A goblin's snare EXPIRES (Traps.LAID_LIFE_MS) — and is disarmed on its
    // record — under a player who may still be standing on the cell the memo
    // was taken for; a snare that is gone stops biting then, not at the next
    // cell crossed.
    if (trap._laid && !Traps.isLive(trap, Date.now())) { this._trapHere = null; return; }
    // The cell the numbers land on — an ABSOLUTE cell, which is what _popEnergy
    // wants (it is the trap's own cell, which is also the player's).
    const { cellIX: ix, cellIY: iy } = tileCellToAbs(this, pc.tx, pc.ty, lix, liy);

    // First contact. spring() returns false for one already recorded, so this
    // branch runs exactly once per trap however long the player stands on it.
    // springTrap: a laid snare springs on its record and mints no save id.
    if (Traps.springTrap(this.save, trap)) {
      const before = this.save.energy ?? 0;
      // The raw trap is shared. Combat.playerDamage applies the receiving
      // player's Hard penalty after boots mitigate both bite and bleed.
      // A laid snare bites at its trapper's power (Traps.trapPower — an
      // elite's snare bites harder); a generated trap at 1.
      // Only boots protect against traps; apply their soak before banking pips.
      const bite = Traps.STEP_ENERGY * Difficulty.get().trapBiteMul * Traps.trapPower(trap);
      Energy.set(this.save, before - (Conditions.damageImmune(this.save) ? 0 : Combat.playerDamage(bite, { boots: this.save.armor?.boots }, 1, this.save.mode, Combat.armorBonus(this.save))));
      const spent = before - this.save.energy;
      this._painFlash(spent);
      // Say the real number: an empty bar loses nothing, so nothing is popped —
      // the toast below is what tells the player what happened either way.
      if (spent > 0) this._popEnergy(-spent, { ix, iy, label: '🪤 trap' });
      this._warnIfTiring(before);
      if (this.updateEnergyDOM) this.updateEnergyDOM();
      const ps = this.playerScreen ? this.playerScreen() : null;
      const bleed = +Combat.playerDamage(Traps.standEnergyPerS() * Traps.trapPower(trap), { boots: this.save.armor?.boots }, 1, this.save.mode, Combat.armorBonus(this.save)).toFixed(1);
      this.flash(`🪤 a trap! −${bleed}⚡/s — step off`,
        ps ? ps.x : undefined, ps ? ps.y - ENERGY_POP_HEAD_PX - 22 : undefined);
      // The reveal has to survive a reload, so it is written now rather than
      // waiting on some later caller's persist.
      if (typeof persistSave === 'function') persistSave(this.save);
      // TRAP PIN: the jaw clamps your leg - the body holds while the world
      // waits. The `pinned` row of Conditions.DEFINITIONS owns how long;
      // update() skips the whole movement block while it holds (_bodyHold —
      // no walking, so no walking energy drain while clamped), and
      // _tickConditions tells the "pried free" story when it runs out.
      Conditions.apply(this.save, 'pinned');
      // The FIRST trap a save ever springs tells its story. A busy screen
      // returns false unmarked (see the story ledger), so the next trap asks
      // again rather than burning the moment - that is correct, not a bug.
      this._storySplashOnce('trap', {
        art: 'trap_jaw',
        title: 'A trap!',
        body: 'Iron jaws snap around your leg. You are trapped!',
      });
      return;   // the bite is this frame's cost; the bleed starts on the next
    }

    // Still standing on a sprung one. Float accumulator → whole pips
    // (bankWhole, the one bank every per-frame drain uses), so a fractional
    // per-frame drain doesn't churn save.energy and the DOM every frame; the
    // loss joins the drain roll-up (_bankDrain) — a number a second stacks
    // into an unreadable column.
    const pips = bankWhole(this, '_trapDrainAccum',
      Combat.playerDamage(Traps.standEnergyPerS() * Traps.trapPower(trap), { boots: this.save.armor?.boots }, 1, this.save.mode, Combat.armorBonus(this.save)) * dt);
    if (pips > 0 && (this.save.energy ?? 0) > 0) this._bankDrain('trap', -this._losePlayerEnergy(pips), { ix, iy, label: '🪤 trap' });
  }

  // Major-road safety reads the player's feet, never the camera anchor. The
  // carriageway warning uses the UTC-day ledger.
  _tickRoadSafety(now = Date.now()) {
    if (typeof RoadSafety === 'undefined' || !this.startWorldM || !this._bootOverlayGone) return;
    const warning = RoadSafety.ROAD_WARNING;
    if (RoadSafety.playerOnMajorRoad(this) && !Macros.usedToday(this.save, warning.ledger, now)) {
      Macros.markToday(this.save, warning.ledger, now);
      persistSave(this.save);
      this._showSafetyCard(warning.card);
    }
  }

  // ── THE DRAIN ROLL-UP ──────────────────────────────────────────────────────
  // Every per-frame change to the bar the player should read as ONE number
  // banks here by LANE (`delta`: negative for a loss, positive for a rest's
  // gain; the cell it names, or the body when none), and _flushDrainPops —
  // once per frame from update() — pops every lane that holds something
  // once per DRAIN_POP_MS, on one clock, and persists what moved.
  _bankDrain(lane, delta, { ix, iy, label } = {}) {
    if (!delta) return;
    const d = (this._drains ||= {});
    const row = d[lane] || (d[lane] = { delta: 0 });
    row.delta += delta; row.ix = ix; row.iy = iy; row.label = label;
  }
  _flushDrainPops(now = performance.now()) {
    const d = this._drains;
    if (!d || now - (this._drainPopT || 0) <= DRAIN_POP_MS) return;
    let any = false;
    for (const row of Object.values(d)) {
      if (!row.delta) continue;
      this._popEnergy(row.delta, { ix: row.ix, iy: row.iy, label: row.label });
      row.delta = 0; any = true;
    }
    if (!any) return;
    this._drainPopT = now;
    if (typeof persistSave === 'function') persistSave(this.save);
  }

  // ── Lava ──────────────────────────────────────────────────────────────────
  // Burned Row embers, surface crater vents and WorldGen.LAVA_DEPTH building rock are lava
  // (T.CAVE_LAVA): walkable, and it burns Combat.LAVA_DMG_PER_S energy a
  // second for as long as the FEET are in it (playerToWorldCell — never the
  // camera anchor). Lava owns an environmental damage lane because the ground,
  // not a foe, deals it: fire resistance reduces it; mode, shield and armour
  // do not. bankWhole
  // banks whole pips through _losePlayerEnergy (Energy.set, the hit flinch);
  // the drain roll-up pops them on the cell, and the burn leaves shop dialogs
  // open. Stands down on an empty bar (Combat.playerDowned — being upright,
  // not being noticed; a Shadow Powder does not cool lava).
  _tickLava(dt) {
    if ((this.depth !== 0 && this.depth !== WorldGen.LAVA_DEPTH) || !this.startWorldM
        || Combat.playerDowned(this.save.energy) || Conditions.flying(this.save)) {
      this._lavaAccum = 0;
      return;
    }
    const pc = this.playerToWorldCell();
    const lix = Math.floor(pc.cx), liy = Math.floor(pc.cy);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(pc.tx, pc.ty));
    const N = entry && entry.cellsPerEdge;
    const embers = this.depth === 0 && typeof StreetVariants !== 'undefined'
      && StreetVariants.hotRoadAt(entry, pc.cx, pc.cy);
    if (!entry || !entry.grid || lix < 0 || liy < 0 || lix >= N || liy >= N
        || (entry.grid[liy * N + lix] !== WorldGen.T.CAVE_LAVA && !embers)) {
      this._lavaAccum = 0;   // stepping out ends the burn: no partial second carries
      return;
    }
    const { cellIX: ix, cellIY: iy } = tileCellToAbs(this, pc.tx, pc.ty, lix, liy);
    const pips = bankWhole(this, '_lavaAccum', Combat.LAVA_DMG_PER_S * dt);
    this._ignitePlayer();   // and the burn outlasts the step out (Conditions `burning`)
    if (pips > 0) {
      const damage = Conditions.fireDamage(this.save, pips);
      this._bankDrain('lava', -this._losePlayerEnergy(damage), { ix, iy, label: embers ? '🔥 embers' : '🔥 lava' });
    }
  }

  // The save heartbeat catches offline deadlines and nearby grass and herbs
  // (SaveState.WILD_REGROWTH) from saves that predate regrowth, including
  // burned tufts. Chunk queries keep this
  // bounded to the current neighbourhood rather than scanning the tile cache.
  // A plant on tilled soil never regrows (SaveState.stopRegrowth); one that
  // already grew back through a bed, in a save from before that rule, is
  // cleared again.
  _tickGrassRegrowth(now = Date.now()) {
    let changed = false;
    const coldPause = typeof Weather !== 'undefined' ? Weather.coldGrassPauseMs(this) : 0;
    const cleared = new Set([...(this.save.picked || []), ...(this.save.burnedObjects || [])]);
    const tilled = (this.depth || 0) === 0 && this.tilledSet?.size ? this.tilledSet : null;
    const onBed = plant => {
      if (!tilled) return false;
      const c = worldMetersToAbsCell(this, plant.x, plant.y);
      return tilled.has(cellKeyFromAbsCell(c.cellIX, c.cellIY));
    };
    const regrown = [];
    if (cleared.size || tilled) {
      const pc = this.playerToWorldCell(), p = playerWorldM(this);
      const radius = Math.max(16, this.viewCells || 0) * this.cellM;
      forEachLoadedTile(pc.tx, pc.ty, entry => {
        WorldGen.forEachItemInBox(entry, 'wildplants',
          p.x - radius, p.y - radius, p.x + radius, p.y + radius, plant => {
            if (!onBed(plant)) {
              // This also teaches SaveState the generated crop kind for an older
              // numeric deadline before the cold-band gate is evaluated.
              if (cleared.has(plant.id)) changed = SaveState.rememberClearedGrass(this.save, plant, now, Math.random, coldPause) || changed;
            } else if (SaveState.stopRegrowth(this.save, plant)) {
              changed = true;
              if (!cleared.has(plant.id)) regrown.push(plant.id);
            }
          });
      });
    }
    // A new array refreshes the memoised setOf membership.
    if (regrown.length) this.save.picked = [...(this.save.picked || []), ...regrown];
    changed = SaveState.regrowGrass(this.save, now, { crop: 'longgrass', elapsedMs: coldPause }) || changed;
    if (changed) persistSave(this.save);
  }

  // Sharp obstacles hurt on entry and throughout contact, including pauses.
  // Exact intervals catch briefly crossed cells; overlapping props count once.
  // Fractional mitigated damage carries between frames.
  _walkHazardCell(tx, ty, cx, cy) {
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    if (!entry?._spawned) return 0;
    const c = tileCellToAbs(this, tx, ty, cx, cy);
    const p = absCellCenterMeters(this, c.cellIX, c.cellIY);
    const half = (entry.tileEdgeM || this.tileEdgeM) / entry.cellsPerEdge / 2;
    const picked = setOf(this.save.picked), chopped = setOf(this.save.chopped);
    const burned = setOf(this.save.burnedObjects);
    let rate = 0;
    for (const list of ['objects', 'wildplants']) {
      WorldGen.forEachItemInBox(entry, list, p.x - half, p.y - half, p.x + half, p.y + half, o => {
        if (!isWalkHazard(o) || o.chopped || picked.has(o.id) || chopped.has(o.id) || burned.has(o.id)) return;
        const oc = worldMetersToAbsCell(this, o.x, o.y);
        if (oc.cellIX === c.cellIX && oc.cellIY === c.cellIY) rate = Math.max(rate, walkHazardDamageRate(o));
      });
    }
    return rate;
  }

  _walkHazardSlow() {
    if (Conditions.flying(this.save)) return false;
    if (this._slowHere === 'tar') return true;
    if (!this.startWorldM) return false;
    const p = this.playerToWorldCell();
    if (this._walkHazardCell(p.tx, p.ty, Math.floor(p.cx), Math.floor(p.cy)) >= CHARRED_SPIKE_DAMAGE_PER_S) return true;
    // Ordinary stakes keep their old slowdown without the charred spikes' damage.
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(p.tx, p.ty));
    if (!entry?._spawned) return false;
    const i = Math.floor(p.cy) * entry.cellsPerEdge + Math.floor(p.cx);
    if (entry.slowCells?.get(i) !== 'stakes') return false;
    const cleared = new Set([...(this.save.picked || []), ...(this.save.burnedObjects || [])]);
    return (entry.objects || []).some(o => o.kind === 'stakes' && o._street !== 'burned'
      && !cleared.has(o.id) && SpawnOwnership.tileCells(this, entry, o, p.tx, p.ty).includes(i));
  }

  // Time-weighted contact damage rate for any moving body, in world metres.
  _walkHazardExposure(x0, y0, x1, y1, visit) {
    if (!this.startWorldM) return 0;
    if (x0 === x1 && y0 === y1) {
      const p = worldMetersToTileCell(this, x0, y0);
      const rate = this._walkHazardCell(p.tx, p.ty, p.ix, p.iy);
      if (rate > 0) visit?.(`${p.tx},${p.ty},${p.ix},${p.iy}`, 0, 1, rate);
      return rate;
    }
    const a = worldMetersToTilePx(this, x0, y0), b = worldMetersToTilePx(this, x1, y1);
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (!(length > 0)) return 0;
    // Mercator tile rows can have different cell counts, so split there
    // before traversing each row's own grid (as ground-fire trails do).
    const cuts = [0, 1], T = WorldGen.TILE_PX;
    if (dy !== 0) {
      for (let row = Math.floor(Math.min(a.y, b.y) / T) + 1; row * T < Math.max(a.y, b.y); row++) {
        cuts.push((row * T - a.y) / dy);
      }
    }
    cuts.sort((u, v) => u - v);
    let exposed = 0;
    for (let i = 1; i < cuts.length; i++) {
      const lo = cuts[i - 1], hi = cuts[i];
      const ty = Math.floor((a.y + dy * (lo + hi) / 2) / T);
      const n = this.cellsForRow ? this.cellsForRow(ty) : this.cellsPerTile;
      const line = [lo, hi].map(t => ({ x: a.x + dx * t, y: a.y + dy * t - ty * T }));
      const rates = new Map();
      Streets.reachIntervals(line, 1, T / n, (ix, iy) => {
        const tx = Math.floor(ix / n);
        const rate = this._walkHazardCell(tx, ty, ix - tx * n, iy);
        if (rate > 0) rates.set(`${ix},${iy}`, rate);
        return false;
      });
      if (visit) {
        for (const [key, rate] of rates) {
          const [ix, iy] = key.split(',').map(Number), tx = Math.floor(ix / n);
          const intervals = Streets.reachIntervals(line, 1, T / n, (x, y) => x === ix && y === iy);
          for (const [start, end] of intervals) {
            if (end > start) visit(`${tx},${ty},${ix - tx * n},${iy}`, lo + start / length, lo + end / length, rate);
          }
        }
      }
      for (const rate of new Set(rates.values())) {
        const intervals = Streets.reachIntervals(line, 1, T / n,
          (ix, iy) => rates.get(`${ix},${iy}`) === rate);
        for (const [start, end] of intervals) exposed += rate * (end - start) / length;
      }
    }
    return exposed;
  }

  _tickWalkHazards(dt, x0, y0, x1, y1) {
    EnvironmentHazards.touch(this, this.save, x0, y0, x1, y1);
    if (Conditions.flying(this.save)) {
      this._walkHazardHere = null;
      this._walkHazardAccum = 0;
      return;
    }
    if (!this.startWorldM || !(dt > 0)) return;
    const contacts = [];
    this._walkHazardExposure(x0, y0, x1, y1, (key, start, end, rate) => contacts.push({ key, start, end, rate }));
    contacts.sort((a, b) => a.start - b.start);
    // The contact the body is still in when the move ends is the cell under
    // its feet at (x1, y1) — keyed exactly as _walkHazardExposure keys it.
    // Never an `end >= 1` float test: interval ends come back a hair under 1
    // (0.9999998), which dropped the contact every other frame and re-charged
    // the entry hit ~30 times a second to a body standing in one bush.
    const at = worldMetersToTileCell(this, x1, y1);
    const endKey = `${at.tx},${at.ty},${at.ix},${at.iy}`;
    const GAP = 1e-6;
    let previous = this._walkHazardHere || null, end = 0, damage = 0;
    for (const contact of contacts) {
      if (contact.start > end + GAP) previous = null;
      if (previous !== contact.key) damage += Combat.incomingDamage(this.save, WALK_HAZARD_ENTRY_DAMAGE);
      damage += Combat.incomingDamage(this.save, contact.rate) * (contact.end - contact.start) * dt;
      previous = contact.key;
      end = contact.end;
    }
    this._walkHazardHere = contacts.some(c => c.key === endKey) ? endKey : null;
    if (Combat.playerDowned(this.save.energy) || Conditions.damageImmune(this.save)) {
      this._walkHazardAccum = 0;
      return;
    }
    const pips = bankWhole(this, '_walkHazardAccum', damage);
    if (pips > 0) this._bankDrain('hazard', -this._losePlayerEnergy(pips));   // the body's own cell, like the stick walk
  }

  // ── The goblin trapper's snares ───────────────────────────────────────────
  // A trapper (Combat.monsterLays) that has noticed the player lays a snare
  // at its declared attack interval on an EMPTY cell on the line between them
  // (Traps.layPoints — midpoint first, never either body's own cell), up to
  // Traps.LAID_MAX live snares of its own at once. The cell must pass
  // Traps.canLay (walkable on the live grid, off the drawn road, under no
  // seated object, no trap already there) and hold none of the player's
  // Magic Traps. The snare itself is the ordinary trap (Traps.layTrap →
  // entry.laidTraps), so _tickTraps bites and bleeds on it exactly as on a
  // generated one, and a Trap Disarm Kit shuts it. Called from
  // wanderCreatures behind the same `unnoticed` / `standDown` gates the blows
  // sit behind. `now` is the loop's performance clock (the cadence); a
  // snare's expiry is wall-clock, like every other expiry on a record.
  _trapperLay(c, now, px, py) {
    if (typeof Traps === 'undefined') return;
    if (c._nextLayT && now < c._nextLayT) return;
    const m = Combat.monster(c.kind);
    if (m.rareBehaviour?.thornTrap) return this._veloxGrowThorns(c, now, px, py);
    const layIntervalMs = m.damageIntervalSeconds * 1000;
    const dist = Math.hypot(px - c.x, py - c.y);
    if (dist > ((m?.range || 1) + TRAPPER_LAY_SLACK_CELLS) * this.cellM) return;
    const wall = Date.now();
    const pc = this.playerToWorldCell();
    // The 3×3 ring of tiles round the player's feet: the trapper is inside
    // the sim bubble, so every cell on the line to the player is in here.
    const ring = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const e = WorldGen.tileCache.get(WorldGen.tileKey(pc.tx + dx, pc.ty + dy));
        if (e) { Traps.pruneLaid(e, wall); ring.push(e); }
      }
    }
    if (Traps.laidOut(ring, c.id, wall) >= Traps.LAID_MAX) {
      c._nextLayT = now + layIntervalMs;
      return;
    }
    const same = (a, b) => a.tx === b.tx && a.ty === b.ty && a.ix === b.ix && a.iy === b.iy;
    const mine = this.cellAt(px, py), own = this.cellAt(c.x, c.y);
    const half = this.cellM / 2;
    const magic = PlacedFloor.forDepth(this.save.magicTraps, this.depth || 0);
    for (const p of Traps.layPoints(c.x, c.y, px, py, this.cellM)) {
      const cell = this.cellAt(p.x, p.y);
      if (!cell.loaded || same(cell, mine) || same(cell, own)) continue;
      const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
      if (!Traps.canLay(entry, cell.ix, cell.iy)) continue;
      const cc = absCellCenterMeters(this, cell.cellIX, cell.cellIY);
      if (magic.some(t => Math.abs(t.x - cc.x) < half && Math.abs(t.y - cc.y) < half)) continue;
      // The snare bites with its trapper's power (its elite factor), like
      // every other blow a guard lands — Traps.trapPower reads it back.
      Traps.layTrap(entry, cell.tx, cell.ty, entry.tileEdgeM || this.tileEdgeM,
        cell.ix, cell.iy, c.id, wall, this.depth || 0, Combat.powerMul(c));
      c._nextLayT = now + layIntervalMs;
      return;
    }
    // Nowhere on the line will take one (rock, road, the player too close):
    // look again in a second rather than on every frame.
    c._nextLayT = now + 1000;
  }

  // Velox grows ordinary, visible brambles under its target. They share the
  // shrub renderer, axe harvest, and contact damage; no hidden metal snare.
  _veloxGrowThorns(c, now, px, py) {
    const row = Combat.monster(c.kind);
    if (Math.hypot(px - c.x, py - c.y) > ((row.range || 2) + TRAPPER_LAY_SLACK_CELLS) * this.cellM) return;
    const wall = Date.now();
    this._tickSummonedThorns(wall);
    c._nextLayT = now + row.damageIntervalSeconds * 1000;
    const active = this._summonedThorns || (this._summonedThorns = []);
    if (active.filter(t => t.plant._thornCaster === c.id).length >= 4) return;
    const at = worldMetersToAbsCell(this, px, py);
    const point = absCellCenterMeters(this, at.cellIX, at.cellIY);
    // This gate excludes homes, roads, reserved cells, existing flora, and
    // player structures. It deliberately permits the player's occupied cell.
    const seat = CreepingVines.seat(this, point.x, point.y, null);
    if (!seat || !Traps.canLay(seat.e, seat.ix, seat.iy)) return;
    const serial = this._thornSerial = (this._thornSerial || 0) + 1;
    const plant = WorldGen.makeWildplant('shrub', point.x, point.y,
      `summoned_thorn:${c.id}:${wall}:${serial}`, {
        _plantArt: 'bramble', _thornCaster: c.id, _thornExpiresAt: wall + 30000,
        _ix: seat.ix, _iy: seat.iy, depth: this.depth || 0
      });
    seat.e.wildplants ||= [];
    seat.e.wildplants.push(plant);
    active.push({ entry: seat.e, plant });
    this._vineRevision = (this._vineRevision || 0) + 1;
  }

  // Runs independently of its caster, so defeated or caught Velox cannot
  // leave permanent hazards. Array replacement also invalidates spatial caches.
  _tickSummonedThorns(now = Date.now()) {
    if (!this._summonedThorns?.length) return;
    const cleared = new Set([...(this.save.picked || []), ...(this.save.chopped || []), ...(this.save.burnedObjects || [])]);
    this._summonedThorns = this._summonedThorns.filter(({ entry, plant }) => {
      if (plant._thornExpiresAt > now && !cleared.has(plant.id) && !plant.picked && !plant.chopped && !plant.burned
          && entry.wildplants?.includes(plant)) return true;
      entry.wildplants = (entry.wildplants || []).filter(p => p !== plant);
      this._vineRevision = (this._vineRevision || 0) + 1;
      return false;
    });
  }

  // ── The player's Magic Traps ──────────────────────────────────────────────
  // Every MAGIC_TRAP_TICK_MS: the first ENEMY (Combat.isEnemy — never game,
  // never a pet, never the player) standing on the cell of an armed trap on
  // this level is CHILLED for MAGIC_TRAP_HOLD_MS — the Frost Powder's own
  // status (Combat.applyFrost: a SLOW, half pace and cadence) — and takes
  // magicTrapDamage() through _damageEnemy with source 'player': the player
  // set the trap, so a trap kill is a player kill (bounty, drop, quest tick).
  // The trap is spent — spliced out of save.magicTraps, which also takes its
  // light off the lightmap (Lighting.collectMagicTraps) — and the save
  // persists. Cells are compared as ABSOLUTE cells (worldMetersToAbsCell), the
  // way every tap and every placed thing is.
  _tickMagicTraps() {
    const list = this.save && this.save.magicTraps;
    if (!list || !list.length || !this.startWorldM) return;
    const now = performance.now();
    if (now - (this._magicTrapT || 0) < MAGIC_TRAP_TICK_MS) return;
    this._magicTrapT = now;
    let armed = null;
    for (const t of PlacedFloor.forDepth(list, this.depth || 0)) {
      const a = worldMetersToAbsCell(this, t.x, t.y);
      (armed || (armed = new Map())).set(cellKeyFromAbsCell(a.cellIX, a.cellIY), t);
    }
    if (!armed) return;
    const caughtSet = setOf(this.save.caught);
    const pc = this.playerToWorldCell();
    const hits = [];
    WorldGen.forEachItemNear('creatures', pc.tx, pc.ty, (c) => {
      if (!Combat.isEnemy(c) || caughtSet.has(c.id) || Conditions.flying(c)) return;
      const a = worldMetersToAbsCell(this, c.x, c.y);
      const key = cellKeyFromAbsCell(a.cellIX, a.cellIY);
      const t = armed.get(key);
      if (!t) return;
      armed.delete(key);                   // one foe per trap
      hits.push({ t, c, ix: a.cellIX, iy: a.cellIY });
    });
    if (!hits.length) return;
    for (const { t, c, ix, iy } of hits) {
      const i = list.indexOf(t);
      if (i >= 0) list.splice(i, 1);
      Combat.applyFrost(c, MAGIC_TRAP_HOLD_MS);
      this._damageEnemy(c, magicTrapDamage(), 'player');
      const at = this._cellToastAt(ix, iy, CELL_PX);
      this.flash('✨ Magic trap sprung', at.x, at.y, undefined, at.anchor);
    }
    persistSave(this.save);
  }

  // THE PAIN EFFECT — what being bitten looks like. Two things on top of the
  // body's own flinch, each on its own side of the reduced-motion line:
  //   • a red pulse around the map's rim — the vignette's construction (nested
  //     1px rings, since Phaser Graphics has no gradient) in the danger red,
  //     faded out by one tween. A fade, not a flicker, so it stays on under
  //     reduced motion: something has to mark the hit for a player who has
  //     turned the rest off;
  //   • a short camera shake, which is motion and is the one piece suppressed.
  // Depth 92: above the vignette (90) and below the work wheel (95), and
  // unmasked like both of them — it is UI about the body, not a world layer.
  _painFlash(dmg) {
    // The BODY's own channel first — the red flick + blood
    // burst every other blow on the player uses (_flashPlayerHit). The rest
    // of this method is what a trap adds on top of that: it is the biggest
    // single hit in the game, so it also reaches the edges of the screen.
    this._flashPlayerHit(dmg);
    if (!this.add || !this.tweens || this.viewLeft == null) return;
    const g = this.add.graphics().setDepth(92);
    const x0 = this.viewLeft, y0 = this.viewTop, size = this.viewSize;
    const RINGS = 12;
    for (let i = 0; i < RINGS; i++) {
      // Quadratic falloff inward, like the vignette's own soft ramp, so the
      // red reads as blood at the edges of vision rather than as a red frame.
      const a = 0.55 * (1 - i / RINGS) ** 2;
      // The UI's own danger red (util.js), not a second one picked here.
      g.lineStyle(1, parseInt(UI_DANGER.slice(1), 16), a);
      g.strokeRect(x0 + i + 0.5, y0 + i + 0.5, size - i * 2 - 1, size - i * 2 - 1);
    }
    this.tweens.add({
      targets: g, alpha: 0, duration: 420, ease: 'Sine.In',
      onComplete: () => g.destroy(),
    });
    if (!this._reducedMotion) {
      try { this.cameras.main.shake(160, 0.006); } catch (_) { /* no camera in a stub scene */ }
    }
  }

  // Debug (☰ › Developer › "Road IDs"): what the vector tiles actually hand us
  // per street, so the street-restoration key can be chosen against real
  // data rather than guessed. For the 3×3 tiles around the player it reports,
  // per `transportation` line feature: the MVT feature id (the decoder reads
  // one; nothing has ever checked it is non-zero), whether an id repeats
  // across tiles (a way clipped into pieces keeping its id) or within one
  // (Planetiler merging same-attribute lines), how many pieces are multi-line
  // (merged), and a sample of features with class / vertices / length. The
  // same numbers for `transportation_name`, whose ids may differ. Copyable via
  // the #errbar overlay, like dumpTileDebug — there is no console on a phone.
  debugRoadIds() {
    const out = [];
    try {
      const { tx, ty } = this.playerToWorldCell();
      const cache = WorldGen.tileCache;
      const tiles = [];
      eachTile3x3(tx, ty, (itx, ity) => {
        const key = WorldGen.tileKey(itx, ity);
        const entry = cache && cache.get(key);
        if (entry && entry.layers) tiles.push({ key, entry });
      });
      out.push(`tiles loaded around player: ${tiles.length}/9 (walk a bit if fewer)`);
      const seenIn = new Map();       // id -> Set(tileKey)
      const report = (layerName) => {
        let feats = 0, withId = 0, multiLine = 0, verts = 0, lenM = 0;
        const perTileIds = new Map();  // tileKey -> Map(id -> count)
        const classes = new Map();
        const sample = [];
        for (const { key, entry } of tiles) {
          const edgeM = entry.tileEdgeM || 0;
          const idsHere = new Map();
          perTileIds.set(key, idsHere);
          for (const l of entry.layers) {
            if (l.name !== layerName) continue;
            const mvtToM = edgeM / (l.extent || 4096);
            for (const f of l.features) {
              if (f.type !== 2 || !f.geom) continue;
              feats++;
              const id = f.id || 0;
              if (id) {
                withId++;
                idsHere.set(id, (idsHere.get(id) || 0) + 1);
                if (!seenIn.has(id)) seenIn.set(id, new Set());
                seenIn.get(id).add(key);
              }
              if (f.geom.length > 1) multiLine++;
              const cls = (f.tags && f.tags.class) || '-';
              classes.set(cls, (classes.get(cls) || 0) + 1);
              let fl = 0, fv = 0;
              for (const line of f.geom) {
                fv += line.length;
                for (let i = 1; i < line.length; i++) {
                  fl += Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y) * mvtToM;
                }
              }
              verts += fv; lenM += fl;
              if (sample.length < 10) {
                const a = f.geom[0][0], b = f.geom[f.geom.length - 1].slice(-1)[0];
                sample.push(`  ${key} id=${id} ${cls}${f.tags && f.tags.subclass ? '/' + f.tags.subclass : ''}`
                  + ` lines=${f.geom.length} verts=${fv} len=${Math.round(fl)}m`
                  + ` (${a.x},${a.y})→(${b.x},${b.y})${f.tags && f.tags.name ? ' "' + f.tags.name + '"' : ''}`);
              }
            }
          }
        }
        // Ids shared by 2+ tiles (a way's pieces keep their id across seams),
        // and ids repeated INSIDE a tile (two features, one id).
        let crossTile = 0, dupInTile = 0;
        for (const [, set] of seenIn) if (set.size > 1) crossTile++;
        for (const [, m] of perTileIds) for (const [, n] of m) if (n > 1) dupInTile++;
        out.push('', `[${layerName}] line features: ${feats}, with non-zero id: ${withId}`
          + ` (${feats ? Math.round(100 * withId / feats) : 0}%)`);
        out.push(`  distinct ids: ${seenIn.size}, ids seen in 2+ tiles: ${crossTile}, ids repeated within a tile: ${dupInTile}`);
        out.push(`  multi-line (merged) features: ${multiLine}, vertices: ${verts}, total length: ${(lenM / 1000).toFixed(1)} km`);
        const top = [...classes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
          .map(([c, n]) => `${c}:${n}`).join(' ');
        out.push(`  classes: ${top}`);
        out.push('  sample:');
        out.push(...(sample.length ? sample : ['  (none)']));
        seenIn.clear();
      };
      report('transportation');
      report('transportation_name');
      // Was this tile served from the network or the IndexedDB cache? A stale
      // cached tile could carry a different build's ids than a fresh one.
      const me = tiles.find(t => t.key === WorldGen.tileKey(tx, ty));
      out.push('', `player tile: ${WorldGen.tileKey(tx, ty)} edge=${me ? Math.round(me.entry.tileEdgeM) : '?'}m`);
    } catch (e) {
      out.push('', 'ERROR: ' + (e && e.stack || e));
    }
    const text = out.join('\n');
    try { console.log('[roadids]\n' + text); } catch (_) {}
    if (window.showError) window.showError('ROAD IDS (copy me)', text);
  }

  // === Starter-area wrappers ===
  // (Per-tile spawning lives in scene_creatures.js › spawnInTile.)
  // Starter-area setup — see Starter.starterTrailAnchor (src/starter.js).
  _starterTrailAnchor() { return Starter.starterTrailAnchor(this); }

  // Starter-area setup — see Starter.pestFreeZone (src/starter.js).
  _pestFreeZone(tx, ty) { return Starter.pestFreeZone(this, tx, ty); }

  // Starter-area setup — see Starter.setStarterCratesAt (src/starter.js).
  _setStarterCratesAt(x, y) { return Starter.setStarterCratesAt(this, x, y); }

  // Starter-area setup — see Starter.placeStarterTrail (src/starter.js).
  _placeStarterTrail(entry, tx, ty) { return Starter.placeStarterTrail(this, entry, tx, ty); }

  // Starter-area setup — see Starter.scatterStarterStash (src/starter.js).
  _scatterStarterStash(entry, tx, ty, spawnIX, spawnIY, usedSeats) { return Starter.scatterStarterStash(this, entry, tx, ty, spawnIX, spawnIY, usedSeats); }

  // Starter-area setup — see Starter.revealStarterTrail (src/starter.js).
  _revealStarterTrail(entry, tx, ty, spawnIX, spawnIY) { return Starter.revealStarterTrail(this, entry, tx, ty, spawnIX, spawnIY); }

  // Starter-area setup — see Starter.placeStarterRelicChest (src/starter.js).
  _placeStarterRelicChest(entry, tx, ty, spawnIX, spawnIY, usedSeats, seatWant) { return Starter.placeStarterRelicChest(this, entry, tx, ty, spawnIX, spawnIY, usedSeats, seatWant); }

  // Starter-area setup — see Starter.carveStarterPlot (src/starter.js).
  _carveStarterPlot(entry, tx, ty, spawnIX, spawnIY, usedSeats) { return Starter.carveStarterPlot(this, entry, tx, ty, spawnIX, spawnIY, usedSeats); }

  // Starter-area setup — see Starter.carveStarterPond (src/starter.js).
  _carveStarterPond(entry, tx, ty) { return Starter.carveStarterPond(this, entry, tx, ty); }

  // Starter-area setup — see Starter.paintPond (src/starter.js).
  _paintPond(entry, tx, ty, cx, cy) { return Starter.paintPond(this, entry, tx, ty, cx, cy); }

  // Starter-area setup — see Starter.carveStarterPondAround (src/starter.js).
  _carveStarterPondAround() { return Starter.carveStarterPondAround(this); }

  // Starter-area setup — see Starter.starterHomeObject (src/starter.js).
  _starterHomeObject(rec) { return Starter.starterHomeObject(this, rec); }

  // Starter-area setup — see Starter.starterHomeWildplant (src/starter.js).
  _starterHomeWildplant(rec) { return Starter.starterHomeWildplant(this, rec); }

  // Starter-area setup — see Starter.starterHomeStream (src/starter.js).
  _starterHomeStream(entry, rec) { return Starter.starterHomeStream(this, entry, rec); }

  // Starter-area setup — see Starter.provisionStarterHome (src/starter.js).
  _provisionStarterHome(entry, tx, ty, spawnIX, spawnIY, usedSeats) { return Starter.provisionStarterHome(this, entry, tx, ty, spawnIX, spawnIY, usedSeats); }

  // Dark-outlined, solid-filled arrow triangle for facing and guidance.
  _drawArrowTriangle(g, tx, ty, blx, bly, brx, bry, outlineAlpha, fillColor) {
    g.lineStyle(2, 0x000000, outlineAlpha);
    g.beginPath();
    g.moveTo(tx, ty);
    g.lineTo(blx, bly);
    g.lineTo(brx, bry);
    g.closePath();
    g.strokePath();
    g.fillStyle(fillColor, 1);
    g.fillTriangle(tx, ty, blx, bly, brx, bry);
  }

  // One footprint: a slight oval, long axis along the step that made it,
  // sitting under the foot that made it rather than on the body's centreline.
  // The lateral shift is the sprite's own half-stance (see
  // FOOT_STANCE_HALF_ART_PX) taken perpendicular to the step and signed by
  // fp.side, so consecutive prints fall either side of the line of travel and
  // the pair straddles it — this is NOT a feet offset of the kind the ground
  // marks used to carry (see feet_anchor.test.js): the two sides cancel, and
  // the track's centreline is still the point the body walked through.
  //
  // Graphics has no rotated-ellipse fill, so the oval is a polygon — 14 points
  // is smooth at this size (a 4px-wide shape), and cheap: at most 5 prints are
  // alive at once.
  _fillFootprint(g, cx, cy, fp) {
    const { ux, uy } = fp;                  // every print carries its step
    const px = -uy, py = ux;                // perpendicular to it
    const off = FOOT_STANCE_HALF_ART_PX * this.playerScale * fp.side;
    const ox = cx + px * off, oy = cy + py * off;
    const pts = [];
    const N = 14;
    for (let i = 0; i < N; i++) {
      const t = (i / N) * Math.PI * 2;
      const a = Math.cos(t) * FOOT_DOT_LONG, b = Math.sin(t) * FOOT_DOT_ACROSS;
      pts.push({ x: ox + ux * a + px * b, y: oy + uy * a + py * b });
    }
    g.fillPoints(pts, true);
  }

  // Edge compass: an arrow parked on the rim of the viewport pointing at a
  // world-space target (the delivery waypoint).
  // Returns the distance to the target in metres so callers can decide when
  // "close enough" retires their arrow.
  //
  // Draws NOTHING for a target already inside the viewport (see below). That
  // is deliberately here and not at the call sites: it is a fact about what an
  // edge compass is for, not a policy any one caller owns, and the callers'
  // own retire rules (the delivery waypoint's 1.2 cells) are about clearing
  // their STATE, which still happens on their own
  // terms. The return value is unchanged either way, so that logic is
  // untouched.
  _drawEdgeCompass(targetWX, targetWY, fillColor, outlineAlpha = 0.85) {
    const { x: pWX, y: pWY } = playerWorldM(this);
    const dxM = targetWX - pWX, dyM = targetWY - pWY;
    const mag = Math.hypot(dxM, dyM);
    if (!(mag > 0.001)) return mag;
    const ux = dxM / mag, uy = dyM / mag;
    const dist = Math.min(this.viewSize / 2 - 18, 140);
    // An edge compass is for a target you CANNOT SEE. Once the target's own
    // cell is inside the masked map rect, the arrow stops being a bearing and
    // becomes clutter parked on the world — and because it parks on a FIXED
    // ring (dist, ~4.4 cells) while the target slides in toward it, the two
    // meet: the compass triangle lands squarely on the first supply crate on the
    // opening screen, hiding the very thing it is pointing at, and pointing
    // past it. Reproduced at 390×844, 360×640 and 768×1024 on a fresh save.
    //
    // Half a cell of inset so a target sitting right on the mask edge — drawn
    // half-clipped, easy to miss — still gets its arrow.
    //
    // "Can I see it?" is a question about the SCREEN, so it's asked of the
    // camera anchor (a peek drag can bring the target into view without the
    // player having moved a step); the arrow itself is a bearing from the body,
    // so it rings the player wherever they now are on screen.
    const ts = this.worldMetersToScreen(targetWX, targetWY);
    const sx = ts.x - this.viewCenterX;
    const sy = ts.y - this.viewCenterY;
    const half = this.viewSize / 2 - CELL_PX / 2;
    const zoom = this.mapZoom || 1;
    if (HeadingUp.active(this)
      ? Math.hypot(sx, sy) * zoom <= half
      : Math.abs(sx) * zoom <= half && Math.abs(sy) * zoom <= half) return mag;
    const ps = this.playerScreen();
    const tipX = ps.x + ux * dist / zoom, tipY = ps.y + uy * dist / zoom;
    // Perpendicular to the bearing gives the triangle's base.
    const pxN = -uy, pyN = ux;
    const back = 14 / zoom, halfW = 7 / zoom;
    this._drawArrowTriangle(this.facingGfx, tipX, tipY,
      tipX - ux * back + pxN * halfW, tipY - uy * back + pyN * halfW,
      tipX - ux * back - pxN * halfW, tipY - uy * back - pyN * halfW,
      outlineAlpha, fillColor);
    return mag;
  }

  // Location guides follow visible targets and otherwise sit on the map rim. Intersect the ray with the rectangle so diagonal
  // bearings reach the edge too, and keep the whole dot inside the mask.
  // `r` is the dot's radius in game px (EDGE_DOT_R for a find; the GPS fix's
  // micro dot passes its own); the dark keyline is a pixel wider.
  _drawEdgeDot(targetWX, targetWY, fillColor, r = EDGE_DOT_R) {
    const dx = targetWX - this.startWorldM.x - this.playerM.x;
    const dy = targetWY - this.startWorldM.y - this.playerM.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    // The visible square in unzoomed coordinates: the map zooms about the
    // view centre (_applyMapZoom), so at zoom z only viewSize / z of it shows
    // — a rim measured on the full square sat outside the picture.
    const inset = 5, zoom = this.mapZoom || 1;
    const halfV = (this.viewSize / 2) / zoom - inset;
    const left = Math.max(0, this.viewCenterX - halfV);
    const right = Math.min(W, this.viewCenterX + halfV);
    const top = Math.max(0, this.viewCenterY - halfV);
    const bottom = Math.min(H, this.viewCenterY + halfV);
    if (left >= right || top >= bottom) return;
    const ps = this.playerScreen();
    const x = Math.max(left, Math.min(right, ps.x));
    const y = Math.max(top, Math.min(bottom, ps.y));
    const tx = dx > 0 ? (right - x) / dx : dx < 0 ? (left - x) / dx : Infinity;
    const ty = dy > 0 ? (bottom - y) / dy : dy < 0 ? (top - y) / dy : Infinity;
    const t = Number.isFinite(Math.min(tx, ty)) ? Math.min(tx, ty) : 0;
    let px = x + dx * t, py = y + dy * t;
    if (HeadingUp.active(this)) {
      // Intersect the player bearing with the visible circle in unzoomed
      // world coordinates, so diagonals survive the circular corner cover.
      const radius = (this.viewSize / 2 - inset) / zoom;
      const cx = this.viewCenterX, cy = this.viewCenterY;
      let ox = ps.x - cx, oy = ps.y - cy;
      const length = Math.hypot(ox, oy);
      if (length >= radius) { ox *= (radius - 1) / length; oy *= (radius - 1) / length; }
      const mag = Math.hypot(dx, dy) || 1, ux = dx / mag, uy = dy / mag;
      const dot = ox * ux + oy * uy;
      const ray = -dot + Math.sqrt(Math.max(0, dot * dot + radius * radius - ox * ox - oy * oy));
      px = cx + ox + ux * ray; py = cy + oy + uy * ray;
    }
    const guide = r === EDGE_DOT_R;
    let onTarget = false;
    if (guide) {
      const target = this.worldMetersToScreen(targetWX, targetWY);
      onTarget = HeadingUp.active(this)
        ? Math.hypot(target.x - this.viewCenterX, target.y - this.viewCenterY) <= (this.viewSize / 2 - inset) / zoom
        : target.x >= left && target.x <= right && target.y >= top && target.y <= bottom;
      if (onTarget) { px = target.x; py = target.y; }
      const pulse = (performance.now() % 3000) / 3000;
      this.facingGfx.fillStyle(fillColor, 0.35 * (1 - pulse));
      this.facingGfx.fillCircle(px, py, r * (1 + 3 * pulse) / zoom);
    } else {
      this.facingGfx.fillStyle(0x000000, 0.85);
      this.facingGfx.fillCircle(px, py, (r + 1) / zoom);
    }
    this.facingGfx.fillStyle(fillColor, 1);
    this.facingGfx.fillCircle(px, py, r / zoom);
    return { x: px, y: py, left, right, top, bottom, onTarget };
  }

  // THE GPS FIX IS NEVER OUT OF SIGHT. The ring (gpsGhost) is drawn whenever
  // there is a fix; once the stick has walked the body so far that the ring's
  // centre is off the visible map (the square, or heading-up's inscribed
  // circle, at the current zoom about the view centre), its bearing takes
  // over: a micro gold dot on the rim (GPS_RIM_DOT), the same rim the MARKERS
  // use, unlabelled — it is not a find to walk to, it is where you are. The
  // ring stays placed (the mask hides it), so the two never show together.
  _drawGpsRimDot() {
    const g = this.gpsGhost;
    if (!this.gpsM || !g?.visible) return;
    const zoom = this.mapZoom || 1;
    const dx = (g.x - this.viewCenterX) * zoom, dy = (g.y - this.viewCenterY) * zoom;
    const half = this.viewSize / 2;
    const out = HeadingUp.active(this) ? Math.hypot(dx, dy) > half : Math.max(Math.abs(dx), Math.abs(dy)) > half;
    if (!out) return;
    this._drawEdgeDot(this.startWorldM.x + this.gpsM.x, this.startWorldM.y + this.gpsM.y, GPS_RIM_DOT.color, GPS_RIM_DOT.r);
  }

  // Every row of MARKERS, each frame.
  _drawMarkers() {
    for (const text of Object.values(this._edgeDotLabels || {})) text.setVisible(false);
    this._edgeDotLabelBounds = [];
    this._edgeDotPoints = {};
    for (const row of MARKERS) this._drawMarker(row);
  }

  // Every row of MARKERS, emptied: their targets are on the floor just left.
  // Each depth switch (changeDepth, _realmSwitchDepth, _passOutToSurface) calls it.
  _clearMarkers() {
    for (const row of MARKERS) {
      if (row.store === 'scene') this[row.key] = null;
      else delete this.save[row.key];
    }
    this._edgeDotTargets = {};
  }

  // A generous hit area keeps the small rim dots usable on touchscreens.
  // `key` is the mark's own (_drawMarker), so each of a row's dots toggles alone.
  // A guide drawn ON its visible target (onTarget) takes no tap: the tap
  // belongs to the crate or find beneath it, or the dot would swallow it.
  _tapEdgeDot(sx, sy) {
    let key = null, nearest = 16 * 16;
    for (const [candidate, point] of Object.entries(this._edgeDotPoints || {})) {
      if (point.onTarget) continue;
      const d2 = (sx - point.x) ** 2 + (sy - point.y) ** 2;
      if (d2 <= nearest) { key = candidate; nearest = d2; }
    }
    if (key === null) return false;
    const hidden = (this._hiddenEdgeDotLabels ||= new Set());
    if (hidden.has(key)) hidden.delete(key);
    else hidden.add(key);
    this._edgeDotLabels?.[key]?.setVisible(!hidden.has(key));
    return true;
  }

  _drawEdgeDotLabel(row, target, marker, point, key = row.key) {
    if (!point) return;
    (this._edgeDotPoints ||= {})[key] = point;
    if (this._hiddenEdgeDotLabels?.has(key)) return;
    const labels = (this._edgeDotLabels ||= {});
    const text = labels[key] ||= this.add.text(0, 0, '', {
      fontFamily: FONT_UI_STACK, fontSize: '11px', color: '#' + row.color.toString(16).padStart(6, '0'),
      stroke: '#151920', strokeThickness: 3,
    }).setDepth(12).setOrigin(0, 0);
    // Names and roles belong to the target; anonymous finds use their kind.
    const raw = target.name || target.roleLabel || marker.label || target.kind || row.label;
    const name = String(raw).replace(/_/g, ' ');
    const destination = name.charAt(0).toUpperCase() + name.slice(1);
    text.setText((marker.source || row.source) + '\n' + (destination.length > 16 ? destination.slice(0, 15) + '…' : destination));
    if (HeadingUp.active(this)) {
      text._huUI = true;
      point = { ...point, ...HeadingUp.toOverlayPt(this, point.x, point.y) };
    }
    const { left, right, top, bottom } = point;
    let x = point.x <= (left + right) / 2 ? point.x + 8 : point.x - text.width - 8;
    let y = point.y - text.height / 2;
    x = Math.max(left, Math.min(right - text.width, x));
    y = Math.max(top, Math.min(bottom - text.height, y));
    const bounds = (this._edgeDotLabelBounds ||= []);
    // Keep each label beside its own dot; crowded bearings must not push
    // earlier labels farther away on every redraw. Tapping still hides one.
    if (HeadingUp.active(this)) {
      // Labels are upright overlay coordinates, so use the visible circle,
      // not the unzoomed world bounds. Fit the corners with minimal inset.
      const radius = this.viewSize / 2 - 8;
      const cx = this.viewCenterX, cy = this.viewCenterY;
      const reachY = Math.sqrt(Math.max(0, radius * radius - (text.width / 2) ** 2));
      y = Math.max(cy - reachY, Math.min(cy + reachY - text.height, point.y - text.height / 2));
      const farY = Math.max(Math.abs(y - cy), Math.abs(y + text.height - cy));
      const half = Math.sqrt(Math.max(0, radius * radius - farY * farY));
      x = point.x <= cx ? point.x + 8 : point.x - text.width - 8;
      x = Math.max(cx - half, Math.min(cx + half - text.width, x));
    }
    text.setPosition(x, y).setVisible(true);
    bounds.push({ left: x, right: x + text.width, top: y, bottom: y + text.height });
  }
  // Each of the row's marks: drop the spent ones, draw the rest. A mark's
  // key (its row and target) carries its label, hit point and tracking memo.
  _drawMarker(row) {
    const all = Buffs.marks((row.store === 'scene' ? this : this.save)[row.key]);
    if (!all.length) return;
    const now = Date.now();
    const kept = all.filter((marker, i) => {
      if ((marker.until != null && now >= marker.until) || row.clearWhen?.(this, marker)) return false;
      if (marker.depth != null && marker.depth !== (this.depth || 0)) return false;
      const key = `${row.key}:${marker.targetId ?? marker.id ?? i}`;
      let target = marker;
      if (row.tracked) {
        // World lookups need not run at render cadence; moving targets refresh
        // twice per second while the edge projection still follows every frame.
        const memo = (this._edgeDotTargets ||= {});
        if (memo[key]?.marker !== marker || now - memo[key].at >= 500) {
          memo[key] = { marker, at: now, target: this._telescopeTrackedTarget(marker) };
        }
        target = memo[key].target;
        if (!target) return false;
      }
      if (row.shape === 'arrow') this._drawEdgeCompass(target.x, target.y, row.color, 0.9);
      else {
        const point = this._drawEdgeDot(target.x, target.y, row.color);
        this._drawEdgeDotLabel(row, target, marker, point, key);
      }
      return true;
    });
    if (kept.length === all.length) return;
    if (row.store === 'scene') this[row.key] = kept.length ? kept : null;
    else {
      if (kept.length) this.save[row.key] = kept;
      else delete this.save[row.key];
      persistSave(this.save);
    }
  }

  // The nearest starter supply crate the player has not opened yet, or null.
  // The crate trail (see _placeStarterTrail) is seeded along the road out to
  // 15 cells, but the viewport is only VIEW_CELLS across — so most of the
  // trail spawns off-screen, and without a bearing the "follow the breadcrumbs"
  // onboarding is unfollowable. Ids are stamped `chest_start_*` at placement,
  // which is what distinguishes them from ordinary POI chests.
  //
  // SUPPLY CRATES FIRST, the relic chest LAST. The relic chest carries the
  // same stamp but is not a crate: it sits a screen out, and on the kerb /
  // ring fallbacks in _placeStarterTrail not necessarily the way the crates
  // went. Plain nearest-first sent the arrow to it whenever the player stood
  // nearer it than the crates — "it pointed south but the crates were east".
  // The chest is the trail's END, so it is the target only once no supply
  // crate is left unopened.
  _nearestStarterCrate(itemId = null) {
    const spent = spentSets(this, this.save);
    // The starter chests of each tile, derived once (util.js derivedObjects)
    // rather than picked out of every cached tile's every object on each ask.
    const starters = [];
    for (const e of WorldGen.tileCache.values()) {
      for (const o of derivedObjects(e, '_starterChests', (o) => (o.kind === 'chest' || o.kind === 'groundstack') && !!o.id && String(o.id).startsWith('chest_start_'))) {
        if (!isSpent(o, spent)) starters.push(o);
      }
    }
    if (itemId) {
      const match = this._nearestObject(o => o.fixedLoot?.id === itemId || o.itemId === itemId, { list: starters });
      if (match) return match;
    }
    return this._nearestObject((o) => o.crate, { list: starters })
      || this._nearestObject((o) => o.kind === 'groundstack', { list: starters })
      || this._nearestObject((o) => !o.crate, { list: starters });
  }
  // THE NEAREST-TO-THE-PLAYER SCAN: the closest thing `pred` accepts (every
  // thing when null), by squared distance from the player's feet (or
  // `from`), over `list` — a tile layer walked through WorldGen.forEachItem
  // ('objects', 'creatures', …) or an array of points. Null for none.
  _nearestObject(pred, { list = 'objects', from = playerWorldM(this) } = {}) {
    let best = null, bestD2 = Infinity;
    const see = (o) => {
      if (!o || !Number.isFinite(o.x) || (pred && !pred(o))) return;
      const dx = o.x - from.x, dy = o.y - from.y, d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = o; }
    };
    if (Array.isArray(list)) list.forEach(see); else WorldGen.forEachItem(list, see);
    return best;
  }

  // Where the green starter arrow points for the ACTIVE ladder step: the space
  // the chip is actually talking about, not a generic breadcrumb.
  //
  //   chest   → nearest unopened starter crate (the relic chest included)
  //   plant   → the tilled-but-empty soil — or the crates while the bag holds
  //             no seed, since the seeds are in them (nearest crate first)
  //   water   → the nearest dry planted crop
  //   restore → the nearest wreck — or the crates while the bag can't pay the
  //             restore cost, since the materials are in them
  //   tilly → Tilly, the delivery house or the growing potato
  //   sell    → Home (selling only happens there)
  //
  // Falling back to the crates for every step pointed the arrow at the relic
  // chest, a screen away, while the chip asked for soil/crop/wreck/house near
  // spawn (the crates pack into the first cells, TRAIL_SPAN). Each
  // unresolvable target still falls back to the crates, which remain worth
  // collecting.
  _starterGuidanceGoal(step) {
    const sv = this.save;
    const nearest = (pts) => this._nearestObject(null, { list: pts });
    // starterPlotAt is the top-left cell centre; aim at the 2x2's middle.
    const plotMiddle = () => (sv.starterPlotAt && Number.isFinite(sv.starterPlotAt.x))
      ? { x: sv.starterPlotAt.x + this.cellM / 2, y: sv.starterPlotAt.y + this.cellM / 2 }
      : null;
    switch (step.event) {
      case 'pickup':
      case 'chest':
        return this._nearestStarterCrate('potato_seed');
      case 'plant': {
        // An empty seed pocket means the crates are the step's real errand —
        // the nearest one is seeded first (STARTER_LOOT's order of need).
        const hasSeed = (sv.inv || []).some(s =>
          s && (s.count || 0) > 0 && ITEM_BY_ID[s.id]?.kind === 'seed');
        if (!hasSeed) return this._nearestStarterCrate('potato_seed') || plotMiddle();
        // Prefer an existing empty bed; otherwise guide the seed action to the plot.
        const plantedCells = new Set((sv.planted || []).map(p => {
          const c = worldMetersToAbsCell(this, p.x, p.y);
          return cellKeyFromAbsCell(c.cellIX, c.cellIY);
        }));
        const open = [];
        for (const key of (this.tilledSet || [])) {
          if (plantedCells.has(key)) continue;
          const [ix, iy] = key.split('_').map(Number);
          open.push(absCellCenterMeters(this, ix, iy));
        }
        return nearest(open) || plotMiddle() || this._nearestStarterCrate();
      }
      case 'restore': {
        // While the bag can't pay a wreck's flat restore price, point at the
        // remaining starter supplies, including loose ground materials.
        const cost = this._wreckRestoreCost(null);
        if (Inventory.count(sv, cost.id) < cost.qty) {
          const crate = this._nearestStarterCrate(cost.id);
          if (crate) return crate;
        }
        const wrecks = [];
        for (const e of WorldGen.tileCache.values()) {
          for (const o of (e.objects || [])) {
            if (this._isHouseWreck(o)) wrecks.push(o);
          }
        }
        return nearest(wrecks) || this._nearestStarterCrate();
      }
      case 'water':
        return nearest((sv.planted || []).filter(p => !p.watered_t && (p.stage ?? 0) < Crops.maxStage()))
          || nearest(sv.planted || []) || plotMiddle() || this._nearestStarterCrate('potato_seed');
      case 'harvest':
        return nearest(sv.planted || []) || this._nearestStarterCrate();
      case 'sell': {
        // Home is the trailer at the frozen trail anchor; startWorldM until a
        // home capture moved it (same resolution rule as _pestFreeZone).
        const a = (sv.starterCratesAt && Number.isFinite(sv.starterCratesAt.x))
          ? sv.starterCratesAt : this.startWorldM;
        return (a && Number.isFinite(a.x)) ? { x: a.x, y: a.y } : this._nearestStarterCrate();
      }
      default:
        return this._nearestStarterCrate();
    }
  }

  // === Tick ===
  update(_, dtMs) {
    const _uB = window.__boot;
    if (!_uB) return this._updateTimed(_, dtMs);
    this._boot_still = false;
    const _ut0 = performance.now();
    try {
      return this._updateTimed(_, dtMs);
    } finally {
      const _dt = performance.now() - _ut0;
      // Sample after movement/heading updates. Compass rotation changes the
      // rendered view even when the player's position stays fixed.
      const _pm = this.playerM, _pk = this.peekM, _rot = this.mapRot || 0;
      const _peekX = _pk?.x || 0, _peekY = _pk?.y || 0;
      const _still = !!_pm && this._boot_lastPX === _pm.x && this._boot_lastPY === _pm.y
        && this._boot_lastRot === _rot
        && this._boot_lastPeekX === _peekX && this._boot_lastPeekY === _peekY;
      if (_pm) { this._boot_lastPX = _pm.x; this._boot_lastPY = _pm.y; }
      this._boot_lastRot = _rot;
      this._boot_lastPeekX = _peekX; this._boot_lastPeekY = _peekY;
      this._boot_still = _still;
      _uB.tick('update (all)', _dt);
      if (_still) _uB.tick('update @still', _dt);
      // Terrain borders and fog rebuild on the frame the player crosses a
      // cell boundary (drawCells sets _boot_crossing from its own borderDirty
      // — see render.js). Road/building canvases retain padded paint and share
      // one later upload slot, so their own profiler rows name those costs.
      // This second tick still uses the SAME whole-update span to separate the
      // crossing's terrain/fog work from steady-state frames.
      if (this._boot_crossing) _uB.tick('update @crossing', _dt);
    }
  }

  _updateTimed(_, dtMs) {
    // The whole per-frame body runs inside a try/catch — INCLUDING the boot
    // and modal-gate prologue, which used to sit before the try and was the
    // one per-frame stretch where a throw could still kill the loop. Phaser's
    // RAF driver reschedules the NEXT frame only AFTER this callback returns
    // (see RequestAnimationFrame.step in vendor/phaser.js), so a single
    // uncaught throw in here would permanently kill the game loop — frozen
    // render plus a dead input plugin, i.e. "the UI stops accepting taps."
    // Swallowing a bad frame keeps the loop (and taps) alive; _reportLoopError
    // surfaces the error so the underlying cause stays diagnosable on a phone.
    try {
    // First frame = the world is on screen. The boot overlay itself now waits
    // on the initial tile load rather than this frame (see create() /
    // _bootOverlayGone) — this flag only times the icon prewarm below.
    if (!this._bootStatusDone) {
      this._bootStatusDone = true;
      // Prewarm the modal-only icon sheets once the boot rush is over — 4s
      // gives the first map tiles and Phaser's own assets first claim on the
      // connection. See IconNet for why (treasure-modal icons were blank for
      // the whole first-fetch on slow lines).
      if (!window.__TEST_MODE) {
        setTimeout(() => { this._prewarmModalIcons(); this._prewarmFx(); }, 4000);
      }
    }
    // THE STORY PAUSE: while a story dialog is up the player takes no damage
    // (Conditions.setDialogShield) and pursuing foes hold still
    // (wanderCreatures). Read once per frame, before any damage lane.
    this._storyPause = this._storyDialogOpen();
    Conditions.setDialogShield(this.save, this._storyPause);
    if (this._storyCadence !== this._storyPause) {
      this._storyCadence = this._storyPause;
      this.game?.loop?.setStepFps?.(this._storyPause ? STORY_PAUSE_FPS : 0);
      window.__boot?.state?.('story cadence', this._storyPause);
    }
    // Keep body.modal-open honest. The MutationObserver in
    // _installModalPadGate misses an overlay that is REMOVED from the document
    // (the story and safety cards are), and a latched class hides the entire
    // bottom HUD. This is only a backstop for that case, and the sync forces a
    // style/layout flush (getClientRects on every .game-modal), so it runs at
    // 3 Hz rather than every step. Elapsed time, not a step count, keeps that
    // rate unchanged when ?fps=0 follows a 90 or 120 Hz display. A long frame
    // runs it once and keeps only the phase remainder; it never catches up in
    // a burst. The same cheap tick relays Phaser's measured display cadence to
    // the sliced tile builder so a fat slice cannot hide a 120 Hz refresh.
    this._housekeepingMs = (this._housekeepingMs || 0) + Math.max(0, dtMs);
    if (this._housekeepingMs >= HOUSEKEEPING_POLL_MS) {
      this._housekeepingMs %= HOUSEKEEPING_POLL_MS;
      const displayFps = this.game?.loop?.actualFps;
      if (displayFps > 0) WorldGen.noteSliceFrameTargetMs?.(1000 / displayFps);
      this._syncModalGate?.();
      this._tickStoryHold();
      this._drainBadgeStories();
      this._lowHealthStory();
      this._firstSaleStory();
      this._firstCoinStory();
      this._firstTasteStories();
      PetStories.drain(this);
      DragonStory.drain(this);
      StoryEncounters.tick(this, Date.now());
      NPC.tickArrivals(this, Date.now());
      Starter.tickIntroductions?.(this);
      this._resumeFirstWeaponPrize?.();
      if (typeof Quests !== 'undefined' && Quests.starterCurrent(this.save)
          && Date.now() >= (this._objectiveCheeringUntil || 0)) this.updateObjectiveDOM();
    }
    this._stopDownedActions();
    const dt = dtMs / 1000;
    this._tickConditions();
    // Spring the peek camera home (no-op unless a drag just ended). FIRST, so
    // every projection below — and every draw pass this frame — reads one
    // settled camera position rather than two.
    this._tickPeek(dt);
    this._tickHomeZoom();
    this._tickMapZoom(dt);
    this._tickHomeIntro(dt);
    HeadingUp.tick(this, dt);
    this._applyMapZoom();
    // Everything drawn AT the player rather than at a world position rides
    // this: the camera is normally on them, so it's the viewport centre, but a
    // peek drag slides them across the map like anything else standing on it.
    // playerScreen() is the GROUND point (feet-on-the-fix, the same point the
    // body's world position projects to); the contact shadow sits a pixel
    // under it, the offset it was created with.
    this._syncPlayerSkin();
    const pScreen = this.playerScreen();
    // …and the body's own centre rides bodyDy above that ground point: the
    // feet nudge while it is standing, 0 once it has collapsed onto its front
    // (playerBodyDy / PLAYER_DOWNED_ROTATION). Everything measured from the
    // sprite's centre below reads this local rather than the nudge, so the
    // whole body — labels included — goes down with it.
    const bodyDy = this.playerBodyDy();
    this.player?.setPosition(pScreen.x, pScreen.y + bodyDy)
      .setRotation(this.playerBodyRotation());
    this.playerShadow?.setPosition(pScreen.x, pScreen.y - 1);
    // Dragon powder is a 1-minute timed buff (this._dragonUntil, in-memory —
    // NOT persisted, so a refresh ends it), not a movement MODE:
    // a dragon walks the same way everyone walks, just with tier-8 boots' speed and energy efficiency (DRAGON_WALK_COST_TIER, see _walkRelics) and double damage. All the
    // edge does is swap the sprite skin
    const dragonActive = this.isDragonActive();
    if (this._dragonBuffActive !== dragonActive) {
      this._dragonBuffActive = dragonActive;
      this._applyDragonSkin(dragonActive);
    }
    // Potion of Blight: the aura itself on the ground point (a ground mark
    // sits on the fix — no body nudge); its countdown is a chip of the
    // status row under the HUD (Buffs.KINDS, _syncStatusRow).
    if (this.isBlightActive()) {
      // A slow breath in alpha only: the SIZE never moves, because the size
      // is the damage radius.
      const breath = 0.5 + 0.5 * Math.sin((performance.now() / 1000 / 1.6) * Math.PI * 2);
      const d = 2 * BLIGHT_R_CELLS * CELL_PX;
      this.blightAura
        .setDisplaySize(d, d)
        .setPosition(pScreen.x, pScreen.y)
        .setAlpha(0.8 + 0.2 * breath)
        .setVisible(true);
    } else if (this.blightAura.visible) {
      this.blightAura.setVisible(false);
    }
    // Action recovery lives on its Eat / Throw button, separate from status
    // effects. Each ticker skips work unless its selected item needs a change.
    this._tickEatButton();
    this._tickThrowButton();
    this._tickConsumableButton();
    let vx = 0, vy = 0;
    let speedMul = 1;
    // Keyboard movement (WASD / arrow keys) is a manual takeover — any
    // non-zero vx/vy here means the player is driving themselves, so latch
    // off GPS for the rest of the session (see disableGpsForSession). The
    // movement STICK is not a takeover: it walks you off the GPS while the
    // GPS keeps tracking you (see _steerManual / _manualOffsetM). That latch
    // must never be reachable outside DEBUG builds — bound unconditionally, a
    // stray keydown on a real GPS-tracked session (an attached keyboard, a
    // Chromebook) would silently strand the player off their real position
    // with no way back but a reload, which reads as "the character sometimes
    // auto-walks somewhere other than the GPS target."
    if (DEBUG && (typeof CompassModules === 'undefined' || CompassModules.isActive(this.save, 'joystick'))) {
      const k = this.keys;
      let wasd = false;
      if (k.A.isDown) { vx -= 1; wasd = true; }
      if (k.D.isDown) { vx += 1; wasd = true; }
      if (k.W.isDown) { vy -= 1; wasd = true; }
      if (k.S.isDown) { vy += 1; wasd = true; }
      // WASD and arrow keys move at the same speed: DEBUG_SPEED_MUL × walk
      // speed for fast debug travel. Kept in sync so the two keyboard
      // schemes feel identical.
      if (wasd) speedMul = DEBUG_SPEED_MUL;
      if (k.LEFT.isDown)  { vx -= 1; speedMul = DEBUG_SPEED_MUL; }
      if (k.RIGHT.isDown) { vx += 1; speedMul = DEBUG_SPEED_MUL; }
      if (k.UP.isDown)    { vy -= 1; speedMul = DEBUG_SPEED_MUL; }
      if (k.DOWN.isDown)  { vy += 1; speedMul = DEBUG_SPEED_MUL; }
      if (vx || vy) this.disableGpsForSession();
    }
    if (this._fastWalk) speedMul = 25;
    this._stepDebugGps(dt);
    // The movement stick — always on screen, always live.
    let stick = (this._movePadHeld && this.joystickVec
      && (typeof CompassModules === 'undefined' || CompassModules.isActive(this.save, 'joystick'))) ? this.joystickVec : null;
    // A heading-up map: the stick and keys push in SCREEN directions.
    if (HeadingUp.active(this)) {
      if (stick) stick = HeadingUp.toWorldVec(this, stick.x, stick.y);
      ({ x: vx, y: vy } = HeadingUp.toWorldVec(this, vx, vy));
    }
    // ONE movement model, at every depth and under every buff (see
    // _steerTarget / _followStep): inputs and GPS fixes move a free-flying
    // TARGET, and the opaque body — still this.playerM, so the camera and the
    // reach/tap origin stay on it — walks toward it. Underground it mines
    // through any wall in the way; on the surface nothing blocks, so it's a
    // plain walk toward the target.
    // TRAP PIN: the jaw clamps your leg - the body holds while the world
    // waits. The whole movement block is gated, so the inputs die with the
    // body: no steering, no drift home, no follow step, and no walking
    // energy drain while clamped. The pin is a status row (Conditions
    // `pinned`); its expiry story lives in _tickConditions.
    // The gate is _bodyHold: the pin above, and SLOW (tar / stakes) as its
    // second reason — a cap on the follow step rather than a hold.
    const bodyHold = this._bodyHold();
    if (this._confusedLoop && !Conditions.active(this.save, 'confused')) this._endConfusedWalk();
    this._expireConfusedRecover?.(performance.now());
    if (this._wreckRepair) {
      // The repair's postupdate pass owns the walk/hammer pose.
    } else if (this._storyPause) {
      // A story can open while a pointer is held or a target is still ahead.
      // Keep receiving GPS fixes, but hold the body until reading finishes.
      this._playDirected(this.player, 'idle');
    } else if (bodyHold.blocked) {
      // Held still, but sharp ground continues hurting.
      const { x, y } = playerWorldM(this);
      this._tickWalkHazards(dt, x, y, x, y);
    } else if (Conditions.active(this.save, 'confused')) {
      const { x, y } = playerWorldM(this);
      const intent = vx || vy ? { x: vx, y: vy } : stick;
      const steerDt = dt * (1 - Conditions.confusionSteering(this.save));
      if (steerDt > 0) {
        if (stick && (stick.x || stick.y)) this._steerManual(stick.x, stick.y, steerDt);
        else this._driftHome(dt);
        this._steerTarget(vx, vy, speedMul, steerDt);
      }
      this._confusedStep(dt, bodyHold.capMS, intent);
      const after = playerWorldM(this);
      this._tickWalkHazards(dt, x, y, after.x, after.y);
    } else {
      if ((stick && (stick.x || stick.y)) || vx || vy) this._confusedRecover = false;
      // Stick → walk yourself off the GPS (costs stamina, boots-scaled).
      if (stick && (stick.x || stick.y)) this._steerManual(stick.x, stick.y, dt);
      // Stick idle for a few seconds → walk back to where you really are.
      else this._driftHome(dt);
      // Keyboard → steer the target directly, free, no offset.
      this._steerTarget(vx, vy, speedMul, dt);
      const walkX = this.playerM.x, walkY = this.playerM.y;
      const walkSeconds = this._followStep(dt, bodyHold.capMS);
      const after = playerWorldM(this);
      this._tickWalkHazards(walkSeconds ?? dt, this.startWorldM.x + walkX, this.startWorldM.y + walkY, after.x, after.y);
      if (walkSeconds < dt) {
        const { x, y } = playerWorldM(this);
        this._tickWalkHazards(dt - walkSeconds, x, y, x, y);
      }
    }
    // THE DRAIN ROLL-UP flushes here, every frame (the stick walk banks in
    // _steerManual, which only runs on a frame the stick is held — a drag
    // that lets go mid-window still gets its pop), one window for every
    // lane: the trap's bleed, lava, thorns, the walk, a rest's gain.
    this._flushDrainPops();

    // Exhaustion underground: hit 0 energy below the surface and you black out
    // and wake up top-side. Guarded so the modal fires once, and skipped in
    // tests (which drive energy directly and don't want a DOM modal).
    //
    // `_passingOut` alone is not enough: it resets when the modal is dismissed
    // but passing out restores no energy, so the gate would refire next frame
    // (an underground blackout lands you at 0 on the surface, and on hard the
    // zero-energy lockout (_zeroEnergyLocked) refuses food/campfire/offline
    // rest, so only Home lifts energy off 0) halving the purse every frame.
    // `save.exhausted` is a second latch that outlives the modal: once tripped
    // it blocks BOTH gates until energy recovers above 0 (Home, a Crow Feather),
    // so a single dry spell costs the purse exactly once.
    //   THE LATCH LIVES IN THE SAVE (`save.exhausted`), not on the scene: a
    // refresh on an empty bar would otherwise charge the half-purse again. The
    // pass-out persists it alongside the money it took.
    if (this.save.exhausted && (this.save.energy ?? 0) > 0) {
      this.save.exhausted = false;
      persistSave(this.save);
    }
    if (this.depth > 0 && (this.save.energy ?? 0) <= 0
        && !this._passingOut && !this.save.exhausted && !window.__TEST_MODE) {
      this.save.exhausted = true;
      this._passOutToSurface();
    }
    // Hard mode only: the surface is not risk-free either. Running the tank
    // dry up top costs the same half-purse penalty as the underground
    // blackout (_passOutOnSurface) — easy mode's surface stays exactly as it
    // was, a hard stop with no cost (see the "too tired" flashes elsewhere).
    if (this.depth === 0 && Difficulty.isHard() && (this.save.energy ?? 0) <= 0
        && !this._passingOut && !this.save.exhausted && !window.__TEST_MODE) {
      this.save.exhausted = true;
      this._passOutOnSurface();
    }

    // (Underground rock-wall collision is handled per-frame inside
    // _followStep, which steps the body toward the target and mines any wall
    // in the way — see the target-follow branch above.)

    // The fix is the yellow ring, fading out to nothing as it nears the body
    // (Render.gpsMarkerStyle). Ring radius
    // falls linearly to half at five cells; the rim dot still indicates an
    // offscreen fix. This is presentation only, at every depth.
    if (this.gpsM) {
      const g = worldMetersToScreen(this,
        this.startWorldM.x + this.gpsM.x,
        this.startWorldM.y + this.gpsM.y);
      const marker = Render.gpsMarkerStyle(Math.hypot(this.gpsM.x - this.playerM.x,
        this.gpsM.y - this.playerM.y) / this.cellM);
      const gx = Math.round(g.x), gy = Math.round(g.y);
      this.gpsGhost.setPosition(gx, gy).setVisible(marker.ringAlpha > 0)
        .setFrame(Render.groundMarkFrame(this, 'gps_ring'))
        .setDisplaySize(marker.width, marker.height).setAlpha(marker.ringAlpha);
    } else if (this.gpsGhost.visible) {
      this.gpsGhost.setVisible(false);
    }
    this._drawWalkHomeHint(dt);
    this._updateWalkHomeCountdown();
    this._updatePlayerAura();

    // SaveSession samples the wall clock on its own cadence. Its lifecycle
    // flush forces an exact timestamp before the tab hides or closes.
    if (SaveSession.touch()) this._tickGrassRegrowth();
    this._tickShrineRegen(dt);
    this._tickFishRegen();

    // Resting AT HOME slowly fills the bar. Float accumulator avoids per-frame
    // integer churn — we only bump save.energy + refresh the DOM when a whole
    // pip has accrued. Test mode skips this so deterministic test runs don't
    // see energy creep.
    //
    // HOME ONLY: owned cells and their edge neighbours grant Home recovery.
    if (!window.__TEST_MODE) {
      const { x: pWX, y: pWY } = playerWorldM(this);
      // Synthetic and adopted Homes share the same owned-cell rest rule.
      const atHome = this.isRestingAtHome(pWX, pWY);
      const maxE = this.getMaxEnergy();
      // WORKING IS NOT RESTING. A work wheel (till / chop / mine / cast / a
      // fight) suspends both rests below. The starter trailer is dropped under
      // the player at spawn and the starter plot is carved two cells from it,
      // inside reach from the trailer's own cell — so a new player's first
      // till ran with the Home rest ticking at 2⚡/s under a 2.25 s wheel
      // that had cost 2⚡, and the bar read the same number before and after
      // ("tilling takes no energy"). And the wheel alone was not enough: a
      // rest that resumed the moment it cleared had a bare-handed 9⚡ chop
      // back on the bar four and a half seconds later ("mining and chopping
      // took no energy"). So a wheel up on any frame, or a spend (spendEnergy), holds
      // the rests for REST_SETTLE_S past it — the player has to actually stop
      // before Home earns a job's price back. See REST_SETTLE_S.
      const restNow = performance.now();
      if (this._workProgress) this._holdRest(restNow);
      const working = !!this._workProgress || restNow < (this._restHoldUntil ?? 0);
      // Carried regeneration jewelry rides the passive-rest accumulator and
      // its working pause. The faster amulet wins; the two never stack.
      const jewelryRegenMs = jewelryRegenIntervalMs(this.save);
      if (!working && Number.isFinite(jewelryRegenMs) && (this.save.energy ?? 0) < maxE) {
        this._accrueRestEnergy('_jewelryAccrueE', dt * 1000 / jewelryRegenMs, maxE);
      } else {
        this._jewelryAccrueE = 0;
      }
      // WALKING THROUGH IS NOT A REST (owner, Sep 2026): the trailer sits
      // where the player passes a dozen times a session, and every pass
      // popped "+N⚡" over their head. The energy still banks from the first
      // frame (the bar shows it); the SPLASH waits until the feet have been
      // in the ring for REST_SETTLE_S — the same settling the wheel gets —
      // and a pass that never settles says nothing, on the way out either.
      if (atHome) { if (this._homeSinceT == null) this._homeSinceT = restNow; }
      else this._homeSinceT = null;
      const settledHome = atHome && restNow - this._homeSinceT >= REST_SETTLE_S * 1000;
      // Hard mode's zero-energy lockout (_zeroEnergyLocked): the trailer
      // doesn't trickle you back up from empty — arriving there puts you
      // straight at a quarter bar (Energy.REVIVE_FRAC; a Crow Feather eaten
      // in the field gives less, see REVIVE_ITEM_FRAC). A campfire is NOT the trailer, so its rest below stays
      // blocked until that floor is crossed.
      const locked = this._zeroEnergyLocked();
      if (atHome && locked) {
        const beforeE = this.save.energy ?? 0;
        Energy.set(this.save, Energy.reviveLevel(maxE));
        this._restAccrueE = 0;
        const gainedE = this.save.energy - beforeE;
        if (gainedE > 0) this._splashEnergyGain(gainedE);
        if (this.updateEnergyDOM) this.updateEnergyDOM();
        persistSave(this.save);
        // The first time Home stands a downed player back up, the villagers'
        // part in it is told (the REVIVAL STORYBOARD). Home only: a Crow
        // Feather or a revival potion is the player's own doing.
        if (gainedE > 0) this._reviveStoryboard();
      } else if (atHome && !working && (this.save.energy ?? 0) < maxE) {
        const bonus = Furniture.restBonus(Furniture.luxuryOf(this.save), dt, this._restRng);
        this._accrueRestEnergy('_restAccrueE', maxE * (dt / HOME_FULL_REST_S) + bonus, maxE, !settledHome);
      } else {
        // Stopped resting: the last few points of a short rest are already in
        // the drain roll-up and pop at its next window. (A quiet pass through
        // Home banked none — see _accrueRestEnergy's `quiet`.)
        this._restAccrueE = 0;
      }
      // Campfire warmth: standing within FIRE_REST_R cells of a lit fire slowly
      // restores energy — the same accumulator trick as the home rest, but it
      // works out in the wild and is slower (FIRE_FULL_REST_S). Independent of
      // the home rest above; a fire can't sit on a building cell so the two
      // rarely overlap. ONE REST, TWO REASONS: `fireside` is a lit fire OR a
      // viewpoint's scope (src/scenic.js — a place to sit, on the fire's own
      // ring and rate; it wards nothing, so it is only a reason HERE).
      if ((this.save.energy ?? 0) < maxE) {
        const fireside = this._nearAny('fires', pWX, pWY, FIRE_REST_R) || this._nearVista(pWX, pWY, FIRE_REST_R);
        if (!working && !locked && fireside) {
          this._accrueRestEnergy('_fireAccrueE', maxE * (dt / FIRE_FULL_REST_S), maxE);
        } else {
          this._fireAccrueE = 0;
        }
      }
      // Streets come back by SIGHT, not by footfall: a stretch of road or
      // footpath that has been inside the player's lit reach for
      // PATH_STONE_DWELL_MS is rebuilt. The scan half memoises on the reach
      // cell, so a frame spent standing still costs one string compare plus a
      // walk of the small in-sight map.
      this._sweepStreets();
      // …and the LIVING LAMPS the feet just came by: a visit flares a lit
      // lamp and pays the ladder for how dim it had got (_visitStreetLamps).
      this._visitStreetLamps(Date.now());
      // …and a house the feet walk through mutters (_houseMutter).
      this._houseMutter();
    }

    // Facing chevron: an open gold V painted on the ground ahead of the feet,
    // pointing along the compass heading (or last movement, as fallback).
    // A ground mark, so it is measured from the feet (pScreen), not the body,
    // and its screen-y is squashed by FACING_CHEVRON_TILT for the south
    // camera's tilt (map-perspective.md).
    this.facingChevronGfx.clear();
    // With a live device compass, heading-up puts phone heading at screen
    // top. Locking the map restores the caret; desktop keeps its fallback.
    const facing = this.facing;
    const fmag = Math.hypot(facing.x, facing.y);
    if (!(HeadingUp.active(this) && this._deviceCompass && !HeadingUp.directionLocked(this)) && fmag > 0.001) {
      const fx = facing.x / fmag, fy = facing.y / fmag;
      // Ground paint sits under the body, so a caret pointing up the screen —
      // the usual case once the compass is locked facing the way you walk —
      // was hidden behind the character. Push it out along the heading, by
      // the least that takes all three points off the body's box on the
      // (turned) screen and off the GPS ring: just past the ring beside or
      // below the feet, past the head straight up.
      const { tip, arm, halfW } = FACING_CHEVRON;
      let push = 0;
      // (along, across) on the ground → the TURNED screen, its y foreshortened,
      // then back into this graphic's map frame. Foreshortening the map's y
      // instead tipped the caret up on its end once heading-up turned the map
      // — it stopped lying flat on the ground the way the GPS ring does.
      const sv = HeadingUp.toScreenVec(this, fx, fy);
      const ground = (u, v) => {
        const w = HeadingUp.toWorldVec(this, sv.x * (u + push) - sv.y * v,
          (sv.y * (u + push) + sv.x * v) * FACING_CHEVRON_TILT);
        return { x: pScreen.x + w.x, y: pScreen.y + w.y };
      };
      const caret = () => [ground(arm, halfW), ground(tip, 0), ground(arm, -halfW)];
      let pts = caret();
      if (this.player) {
        const headPx = this.player.displayHeight / 2 - this.playerBodyDy() + 2;
        const bodyHalfW = this.player.displayWidth * 0.3;
        // The GPS ring under the feet is screen-flat (counter-rotated), so its
        // ellipse is tested on the turned screen too. Padded by a pixel only:
        // the caret sits against the ring, on the ground beside the feet,
        // rather than floating off it.
        const ring = this.gpsGhost?.visible ? this.gpsGhost : null;
        const pad = 1;
        const rx = ring ? ring.displayWidth * GPS_RING.r / GROUND_MARK.bakePx + pad : 0;
        const ry = ring ? ring.displayWidth * GPS_RING.r / GROUND_MARK.bakePx * GPS_RING.tilt + pad : 0;
        const behind = (p) => {
          const s = HeadingUp.toScreenVec(this, p.x - pScreen.x, p.y - pScreen.y);
          if (s.y < 0 && s.y > -headPx && Math.abs(s.x) < bodyHalfW) return true;
          if (!ring) return false;
          const r = HeadingUp.toScreenVec(this, p.x - ring.x, p.y - ring.y);
          return (r.x / rx) ** 2 + (r.y / ry) ** 2 < 1;
        };
        while (push < 64 && pts.some(behind)) { push += 1; pts = caret(); }
      }
      const g = this.facingChevronGfx;
      // Graphics has no round caps or joins, so a dot of the stroke's width
      // at each vertex rounds the ends and closes the apex.
      // The drop shadow falls toward the bottom of the SCREEN: this graphic
      // turns with the map under heading-up, so a fixed +y offset swung the
      // shadow round to the side or above the caret.
      const down = HeadingUp.toWorldVec(this, 0, 1);
      const stroke = (w, color, alpha, d) => {
        const ox = down.x * d, oy = down.y * d;
        g.lineStyle(w, color, alpha);
        g.beginPath();
        g.moveTo(pts[0].x + ox, pts[0].y + oy);
        g.lineTo(pts[1].x + ox, pts[1].y + oy);
        g.lineTo(pts[2].x + ox, pts[2].y + oy);
        g.strokePath();
        g.fillStyle(color, alpha);
        for (const p of pts) g.fillCircle(p.x + ox, p.y + oy, w / 2);
      };
      stroke(FACING_CHEVRON.outlineW, 0x000000, 0.45, 1);   // drop shadow
      stroke(FACING_CHEVRON.outlineW, 0x1a1208, 1, 0);      // dark outline
      stroke(FACING_CHEVRON.fillW, 0xffd24a, 1, 0);         // gold
    }

    // Footprint trail. Each ~2m the player moves, fade existing dots by 10%
    // and drop a fresh one AT THE PLAYER'S CURRENT FEET. Starting alpha is 0.45
    // so the freshest dot reads as a soft press rather than ink.
    {
      const bodyM = this.playerM;
      const lp = this._lastFootprintM;
      const dx = bodyM.x - lp.x, dy = bodyM.y - lp.y;
      // First GPS fix can jump hundreds of meters from playerM=(0,0); skip the
      // single huge step so the inaugural footprint isn't dropped at world
      // origin. 200m = ~13 cells, well outside any normal walking gait.
      const tooFar = dx * dx + dy * dy > 200 * 200;
      if (tooFar) {
        this._lastFootprintM = { x: bodyM.x, y: bodyM.y };
      } else if (dx * dx + dy * dy >= 2 * 2) {
        for (const fp of this.footprints) fp.alpha *= 0.8;
        // Freeze the STEP onto the print: which way it went (unit vector —
        // world axes are the screen's, so this is also its screen direction)
        // and which foot made it, alternating. Both are recorded at drop time
        // rather than read from the player each frame, because a print is a
        // mark left in the ground: turning around must not swivel the ones
        // already behind you.
        const n = Math.hypot(dx, dy) || 1;
        this._footSide = -(this._footSide || 1);
        this.footprints.push({
          x: bodyM.x, y: bodyM.y, alpha: 0.45,
          ux: dx / n, uy: dy / n, side: this._footSide,
        });
        // Cap at 5 so the trail stays short — the 20%/step fade alone would
        // keep ~11 dots alive before they drop below visibility.
        if (this.footprints.length > 5) this.footprints.splice(0, this.footprints.length - 5);
        this._lastFootprintM = { x: bodyM.x, y: bodyM.y };
      }
      // Dots pressed into the GROUND, so they project like any other world
      // point (worldMetersToScreen → the camera anchor) and slide with a peek.
      // The body's world point IS its feet (feet-on-the-fix), so each dot
      // goes on the projected point with no anchor offset — the same point
      // the contact shadow sits on. Redrawn only when a dot's drawn position
      // or ink moves (a step, a fade, a peek): standing still, the same five
      // 14-gons were rebuilt every step.
      const prints = [];
      let printKey = '';
      for (const fp of this.footprints) {
        const s2 = this.worldMetersToScreen(fp.x + this.startWorldM.x,
                                            fp.y + this.startWorldM.y);
        const sx2 = Math.round(s2.x), sy2 = Math.round(s2.y);
        prints.push(sx2, sy2);
        printKey += `${sx2},${sy2},${fp.alpha},${fp.ux},${fp.uy},${fp.side};`;
      }

      if (printKey !== this._footprintKey) {
        this._footprintKey = printKey;
        this.footprintGfx.clear();
        this.footprints.forEach((fp, i) => {
          this.footprintGfx.fillStyle(0x000000, fp.alpha);
          this._fillFootprint(this.footprintGfx, prints[2 * i], prints[2 * i + 1], fp);
        });
      }
    }

    // The bearings at the rim: the Pairy's chest, a telescope or wayfarer
    // sighting, a map's treasure, the delivery's house (MARKERS). The starter
    // dot below draws after, so its label stacks with theirs.
    // facingGfx holds only these per-frame rim bearings, so it is wiped first —
    // without the clear every frame's dot stays behind as a trail.
    this.facingGfx.clear();
    this._drawMarkers();
    this._drawGpsRimDot();

    // Starter guidance follows the location once visible, after its instruction
    // has actually appeared (including after opening dialogs finish).
    if (this.depth === 0 && typeof Quests !== 'undefined' && !Quests.starterHidden(this.save)) {
      const step = Quests.starterCurrent(this.save);
      // Stepping outside releases step one's chip (_starterAwaitsOutside).
      const indoors = this._starterAwaitsOutside();
      if (indoors !== this._starterWasIndoors) { this._starterWasIndoors = indoors; this.updateObjectiveDOM(); }
      // Memoise the goal on a 500 ms clock. _starterGuidanceGoal walks every
      // object in every cached tile (crates, wrecks) — fine as a tap-time
      // query, far too heavy per frame, and it ran per frame for the entire
      // tutorial. The goal only moves when the player acts or walks; half a
      // second of arrow staleness is imperceptible.
      const gNow = performance.now();
      if (!this._starterGoalMemo || gNow - this._starterGoalMemo.t > 500 ||
          this._starterGoalMemo.event !== (step && step.event)) {
        this._starterGoalMemo = {
          t: gNow,
          event: step && step.event,
          goal: step ? this._starterGuidanceGoal(step) : null,
        };
      }
      const objective = document.getElementById('objective');
      if (step && this._starterIntroducedStep !== step.id && this._objectiveStep === step.id
          && !this._dialogOpen() && objective?.getClientRects().length) {
        this._starterIntroducedStep = step.id;
      }
      const goal = indoors ? null : this._starterGoalMemo.goal;
      if (goal) {
        if (this._starterIntroducedStep === step?.id) {
          const point = this._drawEdgeDot(goal.x, goal.y, STARTER_MARK.color);
          this._drawEdgeDotLabel(STARTER_MARK, {}, { label: starterGoalLabel(step, goal) }, point);
        }
      }
    }

    if (!this._lastCheckM ||
        Math.hypot(this.playerM.x - this._lastCheckM.x, this.playerM.y - this._lastCheckM.y) > 20) {
      this._lastCheckM = { ...this.playerM };
      // GPS jitter can carry the smoothed body 20 m inside one tile. Skip that
      // walk re-check once SceneGeo has settled this depth's whole 3×3, or its
      // eight idle waits cost about 3.2 s despite every tile already being ready.
      // Missing, rebuilt and unspawned entries fail the predicate and still heal
      // through this path; boot, retries and Overpass re-entry bypass it entirely.
      this._warmGeometryAround();
      const tileCell = this.playerToWorldCell();
      if (!this._walkTileBlockSettled(tileCell)) {
        window.__boot?.mark('walked 20m — checking tiles');
        this.ensureTilesAround().catch(() => {});
      }
    }

    // Watering + harvesting are still tap-driven. STAGE ADVANCEMENT, however,
    // auto-fires once the per-stage hold has elapsed since the last watering —
    // including for plants that grew while the player was away (offscreen,
    // app closed, tab backgrounded). Cheap: O(plants), tick once a second.
    this._lastGrowthTick = this._lastGrowthTick || 0;
    if (performance.now() - this._lastGrowthTick > 1000) {
      this._lastGrowthTick = performance.now();
      this.advanceGrowth();
    }

    // Every boss fight's clock, resets and serpents (scene_boss.js).
    this._tickBossEncounters();

    // DERELICT LAIRS — the ruins are hard mode's; the STREET structures (a
    // a barricade, a café's hoard — lairs.js ALWAYS_AWAKE_TIERS)
    // are held in every mode, so the pass runs in both and `buildings` says
    // which ruins it may wake. Wake the garrisons of ruins the player
    // has come near and sleep the ones they have left behind (src/lairs.js owns
    // every number). Throttled: the wake ring stands 4 cells outside the sleep
    // ring, which is ~20 seconds of walking, so half a second between passes
    // has margin to spare and this never runs on the ~30 frames between.
    //   Measured from the FEET, never the camera anchor — a peek drag must not
    // wake a ruin the player has not walked to (CLAUDE.md's camera rule).
    //   Surface only: buildingShapes is a surface tile's data, and the world is
    // GPS-mirrored, so a cave level must not wake the ruins above it.
    if (typeof Lairs !== 'undefined' &&
        (this.depth || 0) === 0 && !window.__TEST_MODE &&
        performance.now() - (this._lastLairT || 0) > 500) {
      this._lastLairT = performance.now();
      const lairHome = this._starterTrailAnchor();
      if (lairHome) {
        const pc = this.playerToWorldCell();
        const ring = [];
        eachTile3x3(pc.tx, pc.ty, (tx, ty) => {
          const e = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
          if (e) ring.push({ entry: e, tx, ty });
        });
        // Wounds survive a sleep/wake cycle. In memory only, like every other
        // creature's _hp (combat.js) — this covers walking out of the wake ring
        // and back, not a reload, so a guard you softened up is still softened
        // up when you come round the corner again.
        this._lairHp = this._lairHp || new Map();
        Lairs.stepResidency(ring, {
          candidateOverlay: cand => Starter.introductionLair ? Starter.introductionLair(this, cand) : cand,
          cellM: this.cellM,
          tileEdgeM: this.tileEdgeM,
          playerM: playerWorldM(this),
          homeM: lairHome,
          isClaimed: (key) => this.isClaimedKey(key),
          onCitadelCleared: (key) => this._claimCitadel(key),
          isCitadelActive: (key) => Houses.citadelBattleActive(this.save, key),
          onCitadelGenerated: (key, ids) => {
            const battle = this.save.citadelBattles?.[key];
            if (!battle) return;
            const allIds = [...new Set([...battle.guardIds, ...ids])];
            if (allIds.length === battle.guardIds.length) return;
            battle.guardIds = allIds;
            persistSave(this.save);
          },
          caughtSet: setOf(this.save.caught),
          hpMemo: this._lairHp,
          // A gate's guard re-rises each UTC day (lairs.js DAILY_TIERS).
          dayKey: utcDayKey(),
          buildings: !!Difficulty.get().derelictLairs,
        });
      }
    }

    SpiderWebs.tick(this, dt);
    Pirates.tick(this);
    this.wanderCreatures();
    // Fight tick — bow/staff auto-fire, shots in flight, sword auto-engage.
    // Runs AFTER the creatures have moved (so shots resolve against where the
    // foes actually are this frame). Each melee strike resolves here too.
    Crops.tickEffects(this);
    this._combatTick(dt);
    this._tickBlightAura();
    this._tickFrostAura();
    this._tickCometAura();
    this._tickMoonbeam();
    Companions.tickAll(this);
    tickGroundCoins(this);
    this._tickArena(dt);
    this._tickSchoolyard(dt);
    this._tickSky(dt);
    // Did we just walk onto a trap, or are we still standing on one? Runs
    // beside the fog reveal because it asks the same question — which cell are
    // the player's FEET in — and answers it the same way (playerToWorldCell,
    // never the camera anchor: a peek drag must not spring a trap two cells
    // away, nor stop one under you from biting).
    PressureTraps.tick(this, dt);
    ExplosiveBarrels.tick(this, dt);
    Hives.tick(this, dt);
    Waystones.tick(this);
    EnvironmentHazards.tick(this, dt);
    MushroomGas.tick(this, dt);
    CreepingVines.tick(this, dt);
    Whirlwinds.tick(this, dt);
    this._tickTraps(dt);
    // …and is a guildhall bounty's pack still about (its leash)?
    this._tickGuildBounty();
    this._tickSafetyReminders();
    // …and has a bank loan fallen due (its pirate collector)?
    this._tickBankDebt();
    this._tickRoadSafety();
    // …and which STREET are the feet on — a variant's first-entry story, and
    // whether tar or stakes are slowing the body (the same feet cell).
    this._tickStreetFeet();
    HiddenObjects.tick(this);
    if (!this._templeObserveAt || performance.now() - this._templeObserveAt >= 500) {
      this._templeObserveAt = performance.now();
      Temples.observe(this);
    }
    // …and is the player standing in lava (the lava level only)?
    CaveHazards.tick(this, START_LAT);
    this._tickLava(dt);
    // …or in a campfire?
    this._tickFireTouch();
    this._tickGroundFire();
    // …and did an enemy just walk onto one of the player's Magic Traps?
    this._tickMagicTraps();
    this._revealFog();
    this.drawCells();
    this.drawRoadGeometry();
    this.drawBuildingGeometry();
    if (typeof Multiplayer !== 'undefined') Multiplayer.tick(this);
    if (typeof Weather !== 'undefined') Weather.tick(this, Date.now(), dt * 1000);
    this._syncWeatherReadout?.();
    this.drawObjects();
    GasRender.draw(this);
    this._drawArena();
    this._drawSchoolyard();
    this._drawSky();
    this._drawWorkProgress();
    this.updateHUD();
    } catch (e) {
      // A frame that broke off before drawObjects' sign pass would leave the
      // roof signs pinned on screen (they are <body> overlays) — hide them.
      try { Render.hideRoofSigns(this); } catch (_) { /* never mask the report */ }
      this._reportLoopError(e);
    }
  }

  // Funnel for exceptions thrown inside update(). Keeps the Phaser loop alive
  // (an escaped throw would stop the RAF reschedule and freeze the game + kill
  // input) while still surfacing the error: throttled console.error plus a
  // brief on-screen banner, since DevTools isn't reachable on a phone.
  _reportLoopError(e) {
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    // The latest error and a count, kept for the Developer page's lighting
    // dump: a frame that breaks before the lightmap pass leaves the last
    // uploaded lightmap on screen, and the overlay may have been dismissed.
    this._lastLoopErr = { at: now, count: (this._lastLoopErr?.count || 0) + 1,
      msg: (e && (e.message || e.toString())) || 'frame error', stack: (e && e.stack) || '' };
    if (this._lastLoopErrAt && now - this._lastLoopErrAt < 3000) return;   // throttle a per-frame storm
    this._lastLoopErrAt = now;
    try { console.error('update() frame error (loop kept alive):', e); } catch (_) {}
    try {
      const msg = (e && (e.message || e.toString())) || 'frame error';
      const stack = (e && e.stack) || '';
      // Prefer the copyable error overlay (index.html) so the full message +
      // stack can be read/copied on a phone. Fall back to the transient
      // #banner flash only if the overlay isn't wired up.
      if (typeof window !== 'undefined' && typeof window.showError === 'function') {
        window.showError(`⚠ ${msg}`, stack);
      } else {
        const b = document.getElementById('banner');
        if (b) {
          b.textContent = `⚠ ${msg}`.slice(0, 80);
          b.style.display = 'block';
          clearTimeout(this._loopErrBannerT);
          this._loopErrBannerT = setTimeout(() => { b.style.display = 'none'; }, 4000);
        }
      }
    } catch (_) { /* never let error reporting itself throw */ }
  }

  // Scan save.planted and bump stage on any watered crop whose stage hold
  // (Crops.stageHoldMs — depends on crop) has elapsed. After each advance the crop needs re-watering, so
  // a single tick advances each plant by at most one stage; a long-idle
  // plant catches up over subsequent waterings, not all at once.
  advanceGrowth() {
    const advanced = [];
    if (!Crops.advanceGrowth(this.save, Date.now(), advanced)) return;
    persistSave(this.save);
    // Leaf flecks off each plant that grew — _burstAtWorld drops the ones
    // outside the viewport, which on a 15-minute hold is most of them.
    for (const p of advanced) this._burstAtWorld('sprout', p.x, p.y);
  }

  // ── COMBAT ───────────────────────────────────────────────────────────────
  // Per-frame fight tick: pick up the enemies on screen, let the ACTIVE bow or
  // staff loose its shots (the bow along the compass, the staff at the nearest
  // foe — Combat.shotHeading), fly the shots already out, and —
  // while armed — engage the nearest foe in close reach without being asked.
  // Manually unequipped hands stay idle. The active weapon selects ranged fire;
  // close combat uses the existing melee fallback. The maths (what
  // counts as an enemy, damage per shot, shot flight) all lives in combat.js;
  // this method is the scene glue.
  _combatTick(dt) {
    this._stopDownedActions();
    const { x: px, y: py } = playerWorldM(this);
    const now = performance.now();
    // "On screen" = inside the drawn viewport, measured as a box rather than a
    // radius because the viewport IS a box: a foe in the corner is visible and
    // must count. Half a cell of margin so one stepping in at the edge starts
    // drawing fire the moment it appears rather than a cell later.
    const halfSpanM = (VIEW_CELLS / 2 + 0.5) * this.cellM;
    const enemies = [], charmedAllies = [];
    const potionTargets = this._shots.some(shot => shot.potionId) ? [] : null;
    const explosiveTargets = this._shots.some(shot => !shot.hostile && shot.blastRadiusM > 0) ? [] : null;
    // 3×3 neighbourhood + memoised caught-Set: this runs every frame, and the
    // all-tiles forEachItem with a per-creature Array.includes was an
    // O(cached-creatures × caught) scan that grew with every tile walked.
    // Cheap box cull first, membership test last.
    const caughtSet = setOf(this.save.caught);
    const pcTick = this.playerToWorldCell();
    const considerCreature = (c) => {
      // A blast can catch foes just beyond the viewport; auto-fire still
      // uses only the visible list below.
      if (explosiveTargets && !caughtSet.has(c.id) && Combat.isEnemy(c)) explosiveTargets.push(c);
      if (Math.abs(c.x - px) > halfSpanM || Math.abs(c.y - py) > halfSpanM) return;
      if (caughtSet.has(c.id) || c._surfaceInactive) return;
      if (potionTargets) potionTargets.push(c);
      if (Combat.isCharmed(c)) { charmedAllies.push(c); return; }
      if (!Combat.isEnemy(c)) return;
      enemies.push(c);
    };
    // wanderCreatures has just built the one live sim bubble for this frame.
    // Its 12-cell radius covers the viewport corner and the largest fired
    // blast (the furthest shot plus its two-cell burst), so combat can read
    // those few live references instead of walking every frozen seat in the
    // 3×3 ring again. Direct test/tool calls that skip wander keep the old
    // neighbourhood fallback.
    if (Array.isArray(this._activeCreatures)) {
      for (const c of this._activeCreatures) considerCreature(c);
    } else {
      WorldGen.forEachItemNear('creatures', pcTick.tx, pcTick.ty, considerCreature);
    }

    const visibleEnemies = typeof Visibility === 'undefined' ? enemies
      : enemies.filter(c => !Visibility.hidden(this, c.x, c.y));
    if (!Conditions.meleeOnly(this.save)) DragonStory.tick(this, now, px, py, visibleEnemies);
    const relics = Gear.effectiveRelics(this.save);
    const activeWeapon = Gear.activeWeapon(this.save);
    // The player's attack multiplier (_attackMul — Dragon Powder's ×2, the
    // off-GPS third), the same one each melee strike reads.
    const dmgMul = this._attackMul();

    // ── Bow / staff: one shot a second ──────────────────────────────────────
    // The BOW does not home and does not pick a target: the arrow goes where
    // you are facing, so aiming is turning. The STAFF picks: its bolt is
    // loosed straight at the nearest enemy inside its range, whatever way the
    // body faces, and holds fire (spending no energy) while the nearest is
    // still out of reach. Which is which lives in Combat.SHOT[slot].aim and
    // is resolved by Combat.shotHeading, so this loop never has to know.
    // Firing is gated on an enemy being on screen — otherwise every walk
    // across town would be trailing arrows.
    // Only the ACTIVE weapon fires (save.activeWeapon) — an owned-but-inactive
    // bow or staff sits quiet, exactly like an owned-but-inactive sword doesn't
    // auto-engage below.
    // The staff's next bolt CHARGES by the hand between shots (_drawShots):
    // 0 → 1 over its beat, read off the same clock that fires it. Null (no
    // orb) while nothing is on screen to shoot at or the staff isn't in hand.
    this._staffCharge = null;
    // …and only while one stands within the reach plus a cell
    // (Combat.rangedTriggerM): a foe further off on screen draws no fire.
    // The Shadow Powder is a truce, not a flank: while it hides the player,
    // the cadence holds its fire too. The else-branch re-arms, so the first
    // arrow flies the instant the shadow lifts.
    // A CATCH attempt (a fleeing wheel) is no time to fight: no auto-fire.
    const rangedArmed = !Conditions.meleeOnly(this.save) && !Combat.playerDowned(this.save.energy) && !Conditions.attacksBlocked(this.save) && !this.isShadowActive()
      && !this._workProgress?.flee
      && Combat.anyEnemyWithin(px, py, visibleEnemies, Combat.rangedTriggerM(reachCells(this), this.cellM));
    if (rangedArmed) {
      for (const slot of Combat.RANGED_SLOTS) {
        if (!relics[slot] || activeWeapon !== slot || (slot === 'staff' && Conditions.spellsBlocked(this.save))) continue;
        const due = this._nextShotT[slot];
        if (due == null) {
          // First sighting this weapon has been active for: arm the cadence
          // (the next pass fires it — only one ranged slot is ever active, so
          // there is no stagger between them).
          this._nextShotT[slot] = now;
          continue;
        }
        if (slot === 'staff') {
          this._staffCharge = Math.max(0, Math.min(1,
            1 - (due - now) / (Combat.fireIntervalMs(slot) * Combat.playerAttackIntervalMul(this.save))));
        }
        if (now < due) continue;
        // Where this shot goes — the compass for the bow, the line to the
        // nearest foe in range for the staff. Resolved BEFORE the energy is
        // spent: a staff whose nearest foe is still beyond its range keeps
        // both its energy and its cadence (left due, so it fires the instant
        // one steps in).
        // The staff's range is the player's own reach plus a cell (Combat's
        // rangeCellsFor) — the live one, so it tightens underground with the
        // ring it is derived from. Handed to the spawn below as well, so the
        // bolt flies exactly as far as the check that loosed it.
        const reach = reachCells(this);
        // Confused, the staff can't pick a foe: it fires where you face.
        const heading = Combat.shotHeading(slot, px, py, this.facing, visibleEnemies, this.cellM, reach,
          { confused: Conditions.active(this.save, 'confused') });
        if (!heading) continue;
        // The staff draws energy per bolt (Combat.SHOT.staff.energyCost — the
        // price of its pierce + double punch). No energy → no bolt, SILENTLY:
        // an auto-firing weapon must not spam "too tired" (spendEnergy only
        // flashes when handed coordinates). The cadence is left due, so the
        // first bolt after a meal fires immediately.
        const eCost = Combat.SHOT[slot].energyCost || 0;
        // The bow's AMMO (Combat.SHOT.bow.ammo): no wood in the bag, no arrow.
        // Said ONCE per dry spell, at the player, then silent until wood is
        // back — an auto-firing weapon must not flash every beat.
        const ammo = Combat.SHOT[slot].ammo;
        if (ammo && (ammo.currency ? (this.save.money || 0) : Inventory.count(this.save, ammo.id)) < 1) {
          if (!this._ammoDryWarned) {
            this._ammoDryWarned = true;
            const ps = this.playerScreen();
            this.flash(`Out of ${ammo.currency ? 'coins' : itemName(ammo.id)} — ${slot} idle`, ps.x, ps.y + this.playerBodyDy());
          }
          continue;
        }
        if (eCost && !this.spendEnergy(eCost)) continue;
        if (Combat.playerDowned(this.save.energy)) continue;
        // A Speed hall shortens the beat (Combat.trainingIntervalMul); the
        // shot keeps its damage, so speed is more shots, not bigger ones.
        this._nextShotT[slot] = now + Combat.fireIntervalMs(slot) * Combat.playerAttackIntervalMul(this.save);
        if (slot === 'staff') this._staffCharge = 0;
        // The tier sizes the shot too (a staff bolt grows with it — both its
        // sweep and its drawn dot, stamped on the shot by spawnShot).
        const shot = Combat.spawnShot(slot, px, py, heading, this.cellM,
                                      Combat.shotDamage(relics, slot, this.save.playerClass) * dmgMul
                                        + this._attackFlat(Combat.TRAINING_SLOT_KIND[slot]),
                                      relics[slot].tier, reach);
        // A bow's arrow and a staff's bolt wear the relic's MATERIAL colour
        // (MATERIAL_TIERS .color) — a Frost bow looses ice-blue arrows, a
        // Crimson staff red bolts. _drawShots reads a shot's own `color`
        // ahead of the slot's.
        if (shot && (slot === 'bow' || slot === 'staff')) {
          shot.color = shotTierColour(slot, relics[slot].tier);
        }
        if (shot && ammo?.currency) {
          this._ammoDryWarned = false;
          addMoney(this.save, -1);
          persistSave(this.save);
        } else if (shot && ammo) {
          // Every `ammo.shots`-th arrow burns one wood (save.ammoShots counts
          // toward it, so the tally survives a reload).
          this._ammoDryWarned = false;
          this.save.ammoShots = (this.save.ammoShots || 0) + 1;
          if (this.save.ammoShots >= ammo.shots) {
            this.save.ammoShots = 0;
            Inventory.remove(this.save, ammo.id, 1);
            this._clampSelSlot();
            if (this.buildInventoryDOM) this.buildInventoryDOM();
            persistSave(this.save);
          }
        }
        if (shot) {
          // A nearest-aim heading is the line to the foe, so its length is
          // the distance the launch lift settles over; a facing shot's is not.
          this.loosePlayerShot(shot, Combat.SHOT[slot].aim === 'nearest' && !Conditions.active(this.save, 'confused')
            ? Math.hypot(heading.x, heading.y) : shot.rangeM);
          // Keep the bow's existing ledger key; the staff gets its own first shot.
          // Only a fired projectile tells the story, never equip or a dry cadence.
          if (slot !== 'musket') this._toolActionStory(slot === 'bow' ? 'shoot' : 'staff');
        }
      }
    } else {
      // Nothing to shoot at — re-arm, so the next foe to walk on screen is shot
      // at almost immediately instead of waiting out a cadence that has been
      // ticking away in an empty street.
      this._nextShotT = {};
    }

    // ── Castle turrets: Wood bow arrows at 1/5 the player's cadence ─────────
    // Every turret on screen with the player shoots at the nearest enemy on
    // screen (Combat.turretTick — the maths, the damage and the rate all live
    // in combat.js). Surface only: caves have no castles, and a foe down
    // there must not draw fire from a rim two hundred metres overhead.
    if (enemies.length && this.depth === 0) {
      this._turretFire(now, px, py, halfSpanM, enemies, pcTick);
    } else {
      this._turretNextT = {};          // re-arm at the phase on the next sighting
    }

    if (this._shots.length) {
      // What stops an ARROW (staff bolts pierce and never consult this):
      // underground, cave rock — _cellBlocked is the SAME test the body walks
      // against, so what blocks you blocks your arrows; on the surface, of
      // the props that give sight cover (Visibility) only an unbroken
      // stronghold wall and a fully grown trunk stop a shot: an unchopped
      // tree on its full-canopy art (treeArtFrame 3) or a mature fruit tree.
      // Tall rocks, bushes, hedges and younger trees all let an arrow by.
      // The surface set is built lazily
      // when a shot is actually in flight: stepShots samples the test every
      // half-cell of every shot, far too often for a per-sample object scan.
      let solidCells = null;
      const shotBlocked = (x, y, shot) => {
        if (shot?.hostile && enemySightBlocked(this, shot._sourceGuard || {}, x, y)) return true;
        if (this._cellBlocked(x, y)) return true;
        if (this.depth !== 0) return false;
        if (!solidCells) {
          solidCells = new Set();
          const choppedSet = setOf(this.save.chopped);
          const brokenSet = this.brokenRockSet || setOf(this.save.brokenRocks);
          WorldGen.forEachItemNear('objects', pcTick.tx, pcTick.ty, (o) => {
            if (o.kind === 'stronghold_wall') {
              if (o.broken || brokenSet.has(o.id)) return;
            } else if (o.kind === 'tree') {
              if (o.chopped || choppedSet.has(o.id) || treeArtFrame(o) !== 3) return;
            } else if (o.kind === 'fruittree') {
              if (o.chopped || choppedSet.has(o.id) || !Crops.fruitTreeState(o).mature) return;
            } else return;
            if (Math.abs(o.x - px) > halfSpanM * 2 || Math.abs(o.y - py) > halfSpanM * 2) return;
            const c = worldMetersToAbsCell(this, o.x, o.y);
            solidCells.add(c.cellIX + '_' + c.cellIY);
          });
        }
        const cc = worldMetersToAbsCell(this, x, y);
        return solidCells.has(cc.cellIX + '_' + cc.cellIY);
      };
      // Hostile arrows can hit the player or an awake, unwarded neighbour. A
      // friendly shot never sweeps it, a hostile one never sweeps `enemies`
      // — stepShots keeps the two lanes apart.
      const playerTarget = { id: 'player', x: px, y: py };
      for (const shot of this._shots) {
        if (!shot._sourceGuard) continue;
        shot.hostile = !Combat.isCharmed(shot._sourceGuard);
        shot.source = shot.hostile ? 'enemy' : 'ally';
      }
      this._shots = Combat.stepShots(this._shots, dt, enemies,
        Combat.HIT_RADIUS_CELLS * this.cellM,
        (target, shot) => this._shotHitsTarget(target, shot),
        { blocked: shotBlocked, cellM: this.cellM,
          hostileTargets: [playerTarget, ...(this._npcCombatTargets || []), ...charmedAllies],
          explosiveTargets, potionTargets,
          canHit: (target, shot) => this._shotCanHit(target, shot),
          onFireCell: (x, y, shot) => this._igniteFireballTrail(shot, x, y),
          onFireSegment: (x0, y0, x1, y1, shot) => this._igniteFireballTrail(shot, x0, y0, x1, y1),
          onExplode: shot => {
            if (shot.projectile === 'explosive_flask') this._explodeFlask(shot);
            this._burstAtWorld('trailspark', shot.x, shot.y,
              { colour: '#ff742d', ringPx: shot.blastRadiusM / this.cellM * CELL_PX });
          } });
    }
    this._drawShots();

    // ── Melee: auto-engage ─────────────────────────────────────────────────
    // An armed player, or one who owns no weapon yet, engages the nearest
    // enemy IN REACH automatically. Explicit Unequip disables this lane
    // (Gear.meleeActive).
    if (!Combat.playerDowned(this.save.energy) && !Conditions.attacksBlocked(this.save) && Gear.meleeActive(this.save) && !this._workProgress && !this._wreckRepair) {
      let best = null, bestD2 = Infinity;
      for (const c of visibleEnemies) {
        // ARM'S LENGTH, not the lit reach (Combat.MELEE_REACH_CELLS): a sword
        // swings as far as a monster bites and no further.
        if (!Combat.inMeleeReach(c.x, c.y, px, py, this.cellM, Gear.activeWeapon(this.save))) continue;
        const d2 = (c.x - px) * (c.x - px) + (c.y - py) * (c.y - py);
        if (d2 < bestD2) { bestD2 = d2; best = c; }
      }
      // No foe at arm's length: an active hive (a mushroom house) beside the
      // player takes the swing, measured to its body (Hives.meleeReachPadM).
      if (!best && typeof Hives !== 'undefined') {
        for (const house of Hives.nearby(this)) {
          if (!Combat.inMeleeReach(house.x, house.y, px, py, this.cellM, Gear.activeWeapon(this.save),
            Hives.meleeReachPadM(house, this.cellM))) continue;
          const d2 = (house.x - px) * (house.x - px) + (house.y - py) * (house.y - py);
          if (d2 < bestD2) { bestD2 = d2; best = house; }
        }
      }
      if (best) this.startCombat(best, { auto: true });
    }

    this._drawEnemyHealth(enemies);
  }

  _applyCondition(id, options = {}) {
    // A fresh row pops its word and flicks the body from _announceStatuses
    // (the next condition tick), as every status does; poison keeps its
    // one-time lesson.
    const fresh = Conditions.apply(this.save, id, Date.now(), options);
    this._syncAttackConditionSpeed();
    if (fresh && id === 'confused') this._confusedRecover = true;
    if (fresh && id === 'poison') {
      if (!this.save.poisonLearned) {
        this.save.poisonLearned = true;
        this.showMessageModal({ title: 'Poisoned', body:
          'A purple chill creeps from the bite. At the healthcare site, an antidote waits to draw it out.' });
      }
    }
    persistSave(this.save);
    this._syncStatusRow();
  }

  // Rescale an in-progress swing/shot when stun starts, expires or is cured.
  _syncAttackConditionSpeed() {
    const mul = Conditions.attackIntervalMul(this.save);
    const ratio = mul / (this._conditionAttackIntervalMul || 1);
    this._conditionAttackIntervalMul = mul;
    if (ratio === 1) return;
    const now = performance.now();
    if (this._nextBlowT > now) this._nextBlowT = now + (this._nextBlowT - now) * ratio;
    for (const slot of Object.keys(this._nextShotT || {})) {
      if (this._nextShotT[slot] > now) this._nextShotT[slot] = now + (this._nextShotT[slot] - now) * ratio;
    }
  }

  _tickConditions() {
    const giantExpired = Energy.expireGiant(this.save);
    const shrinkingExpired = Energy.expireShrinking(this.save);
    if (giantExpired || shrinkingExpired) {
      this._syncPlayerSkin();
      this.updateEnergyDOM();
      persistSave(this.save);
    }
    if (!this._conditionVisibilityHandler) {
      this._conditionVisibilityHandler = () => { this._conditionLastT = null; };
      document.addEventListener('visibilitychange', this._conditionVisibilityHandler);
      const resetClock = this._conditionVisibilityHandler;
      this.events?.on('pause', resetClock);
      this.events?.on('resume', resetClock);
      this.events?.once('shutdown', () => {
        document.removeEventListener('visibilitychange', resetClock);
        this.events?.off('pause', resetClock);
        this.events?.off('resume', resetClock);
        this._conditionVisibilityHandler = null;
        this._conditionLastT = null;
        document.getElementById('status-row')?.remove();
        this.statusRowEl = null;
      });
    }
    const now = performance.now();
    const elapsed = !document.hidden && this._conditionLastT != null ? now - this._conditionLastT : 0;
    this._conditionLastT = document.hidden ? null : now;
    const before = this.save.energy ?? 0;
    const burningExposure = this._playerFireExposure?.() || false;
    if (burningExposure) this._ignitePlayer();
    const wasPinned = Conditions.active(this.save, 'pinned');
    const result = Conditions.tick(this.save, elapsed, { burningExposure });
    this._syncAttackConditionSpeed();
    // A trap's pin that RUNS OUT (not one an Antidote pried open) tells the
    // "pried free" story once per save (a busy screen returns false
    // unmarked; the splash is lost that once, which is fine).
    if (wasPinned && !Conditions.active(this.save, 'pinned')) {
      this._storySplashOnce('trap_free', {
        art: 'trap_free',
        title: 'You pry yourself free',
        body: "You force the iron jaws apart and pull your leg free.",
      });
    }
    if (result.lost > 0) {
      this._flashPlayerHit(result.lost);
      this._popEnergy(-result.lost);
      this._warnIfTiring(before);
      this.updateEnergyDOM();
    }
    if (result.ticks || result.expired) persistSave(this.save);
    this._announceStatuses();
    this._syncStatusRow();
  }

  // THE ANNOUNCEMENT. A status or a timed effect that has just LANDED on the
  // player — a row of Conditions.DEFINITIONS newly active, a row of
  // Buffs.KINDS whose expiry is newly set or pushed out (a second potion on
  // top of the first, a torch relit, counts) — flicks the body in the row's
  // own colour (_flashPlayerStatus → _updatePlayerAura, for
  // Combat.STATUS_FLASH_MS, the flick a foe gets) and pops the row's word on
  // the player's cell (_popCellNumber, the tier the "+N⚡" uses). Read off
  // the two owning tables every frame from _tickConditions, so a new row
  // announces itself with no call at its writer — the same way the status
  // row shows it. The first pass only takes stock: a save loaded with three
  // potions running is not three things landing at once.
  _announceStatuses() {
    const seen = this._statusSeen;
    const next = {};
    const now = Date.now();
    for (const [id, def] of Object.entries(Conditions.DEFINITIONS)) {
      if (!Conditions.active(this.save, id)) continue;
      next['c:' + id] = 1;
      if (seen && !seen['c:' + id]) this._flashPlayerStatus(def.label, def.ink, def.bg);
    }
    for (const [id, k] of Object.entries(Buffs.KINDS)) {
      const until = Buffs.until(id, this.save, this);
      if (!(until > now)) continue;
      next['b:' + id] = until;
      // Pushed out by more than a clock's jitter: a relit torch, a second
      // potion. A buff merely still running is not announced again.
      const prev = seen?.['b:' + id];
      if (seen && (prev == null || until > prev + STATUS_EXTEND_SLACK_MS)) this._flashPlayerStatus(k.name, k.color, k.stroke + 'e8');
    }
    this._statusSeen = next;
  }
  // `bg` is the row's chip background (a condition's `bg`, a buff's stroke
  // at the status row's alpha) — the word wears the same chip as the row.
  _flashPlayerStatus(label, color, bg) {
    this._statusFlashUntilT = performance.now() + Combat.STATUS_FLASH_MS;
    this._statusFlashTint = parseInt(String(color).slice(1), 16);
    let ix, iy;
    if (this.startWorldM && this.originPx && typeof playerReachCell === 'function') {
      const p = playerReachCell(this);
      ix = p.cellIX; iy = p.cellIY;
    }
    this._popStatusWord(label, color, bg, ix, iy);
  }
  // The status word at the energy pop's seat on the player's cell — above
  // the head (_energyPopAt), where the toast stack lifts it clear of the
  // "-N" that landed with it — in the status tier.
  _popStatusWord(text, color, bg, ix, iy) {
    if (!this.add) return null;
    const at = this._energyPopAt(ix, iy);
    return this._toast(text, { tier: 'status', color, bg, ...at });
  }

  // One icon and countdown per effect in the fixed top grid. Accessible
  // labels retain names and drains; only changed timers write to the DOM.
  _syncStatusRow() {
    const row = this.statusRowEl;
    if (!row) return;
    const chips = [];
    for (const [id, def] of Object.entries(Conditions.DEFINITIONS)) {
      if (!Conditions.active(this.save, id)) continue;
      // The drain the row levies NOW: a burn's grows with its exposure
      // (Conditions.burnTickLoss, the charge advanceBurn levies); a row with
      // no drain of its own (the trap pin) shows only its time.
      const left = this.save.conditions[id].remainingMs;
      const loss = id === 'burning' ? Conditions.burnTickLoss(left) : def.energyLoss;
      const drain = def.intervalMs ? ` · −${loss} energy / ${shortDuration(def.intervalMs)}` : '';
      chips.push({ id, icon: def.icon, kind: 'debuff', ink: def.ink, bg: def.bg, time: shortDuration(left), text: `${def.label} · ${shortDuration(left)}${drain}`,
        name: def.label, effect: () => Conditions.describe(id) });
    }
    for (const b of Buffs.active(this.save, this)) {
      chips.push({ id: b.id, icon: b.icon, kind: 'buff', action: b.action, ink: b.color, bg: b.stroke + 'e8', time: shortDuration(b.remainingMs), text: `${b.name} · ${shortDuration(b.remainingMs)}`,
        name: b.name, effect: () => Buffs.describe(b.id) });
    }
    // A live boss fight's clock (BossEncounters — the citadel's, the serpent's).
    for (const e of BossEncounters.list(this.save)) {
      const chip = BossEncounters.KINDS[e.kind].chip;
      chips.push({ id: `boss_${e.key}`, icon: chip.icon, kind: 'boss', ink: chip.ink, bg: chip.bg, time: shortDuration(e.remainingMs), text: `${chip.label} · ${shortDuration(e.remainingMs)}`,
        name: chip.label, effect: () => chip.effect });
    }
    const hide = chips.length === 0;
    if (row.hidden !== hide) row.hidden = hide;
    const order = chips.map((c) => c.id).join(',');
    if (this._statusRowDOM !== order) {
      this._statusRowDOM = order;
      const keep = new Set(chips.map((c) => c.id));
      for (const el of [...row.children]) if (!keep.has(el.dataset.id)) el.remove();
      for (const c of chips) {
        let el = row.querySelector(`[data-id="${c.id}"]`);
        if (!el) {
          // Every chip is a button: an actionable one (the portal's Return)
          // acts, the rest have the Dragon Spirit name the effect.
          el = document.createElement('button');
          el.type = 'button';
          el.addEventListener('click', e => {
            e.stopPropagation();
            if (this._dialogOpen()) return;
            if (c.action) this[c.action]?.();
            else this._showStatusHelp(el);
            this._syncStatusRow();
          });
          el.className = 'status-chip';
          el.dataset.id = c.id;
          el.dataset.kind = c.kind;
          const icon = document.createElement('span');
          icon.className = 'status-icon';
          icon.setAttribute('aria-hidden', 'true');
          const frame = StatusIcons.frames[c.icon], scale = 32 / StatusIcons.cellSize;
          icon.style.backgroundImage = `url("${StatusIcons.src}")`;
          icon.style.backgroundSize = `${StatusIcons.width * scale}px ${StatusIcons.height * scale}px`;
          icon.style.backgroundPosition = `${-(frame % StatusIcons.cols) * 32}px ${-Math.floor(frame / StatusIcons.cols) * 32}px`;
          const timer = document.createElement('span');
          timer.className = 'status-time';
          timer.setAttribute('aria-hidden', 'true');
          el.append(icon, timer);
          el._statusTimer = timer;
          el.style.color = c.ink;
          el.style.background = c.bg;
        }
        row.append(el);   // append moves an existing chip into table order
      }
    }
    for (const c of chips) {
      const el = row.querySelector(`[data-id="${c.id}"]`);
      if (!el) continue;
      el._statusChip = c;
      if (el._statusTimer.textContent !== c.time) el._statusTimer.textContent = c.time;
      if (el.title !== c.text) {
        el.title = c.text;
        el.setAttribute('aria-label', c.text);
      }
    }
  }

  // A tapped status chip: the Dragon Spirit names the effect, says what it
  // does (Conditions.describe, Buffs.describe, a boss chip's `effect`) and
  // how long is left, in the speech bubble pointing at the chip.
  _showStatusHelp(el) {
    const c = el._statusChip;
    if (!c) return;
    this.showMessageModal({ kind: 'spirit', title: `${c.name} · ${c.time}`, okLabel: 'Got it',
      source: el, body: c.effect() || c.text });
  }

  // The row itself, at the top centre (its CSS in
  // STATUS_ROW_CSS, injected once like the road chip's). Built in create()
  // beside the other chips; _syncStatusRow fills it.
  _buildStatusRow() {
    if (typeof document === 'undefined') return;
    ensureStyle('status-row-style', STATUS_ROW_CSS);
    let el = document.getElementById('status-row');
    if (!el) {
      el = document.createElement('div');
      el.id = 'status-row';
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', 'Active effects');
      el.tabIndex = 0;
      document.body.appendChild(el);
    }
    el.replaceChildren();
    el.hidden = true;
    this.statusRowEl = el;
    this._statusRowDOM = null;
  }

  // ── Fire on the body ──────────────────────────────────────────────────────
  // Standing IN a campfire (FIRE_TOUCH_CELLS of one on this depth — warmth is
  // FIRE_REST_R, the touch is the hearth itself) or in lava (_tickLava) sets
  // the player BURNING: the `burning` row of Conditions.DEFINITIONS, on the
  // ticker poison runs on. Conditions owns exposure accumulation and scaled
  // damage; this hook starts the status and its feedback. Contact is reported
  // at most once a tick-interval, preserving the accumulated duration and
  // avoiding a save every frame. Never off an empty bar (Combat.playerDowned).
  _ignitePlayer() {
    const now = performance.now();
    if (now < (this._igniteNextT || 0) || Combat.playerDowned(this.save.energy) || Conditions.flying(this.save)) return false;
    this._igniteNextT = now + Conditions.DEFINITIONS.burning.intervalMs;
    // CONTACT with fire (lava, embers, a hearth, burning ground): it lights
    // the burn and exposure grows it (Conditions.tick burningExposure); a
    // HIT of fire (an elemental's touch, a blast) banks on top instead.
    this._applyCondition('burning', { stack: false });
    return true;
  }
  _tickFireTouch() {
    if (!this.startWorldM || !this.save.fires?.length) return;
    const { x: px, y: py } = playerWorldM(this);
    if (this._nearAny('fires', px, py, FIRE_TOUCH_CELLS)) this._ignitePlayer();
  }

  _shotCanHit(target, shot) {
    if (Combat.isPacified(target) || Combat.isPacified(shot._sourceGuard)) return false;
    if (Combat.isConcealed(target)) return false;
    if (shot.potionId) return target.id !== 'player';
    // Recheck at impact: an earlier flower in this same frame may have changed
    // the source's or target's allegiance since the target lists were built.
    if (shot._sourceGuard && shot.hostile === Combat.isCharmed(shot._sourceGuard)) return false;
    if (!shot.hostile) return Combat.isEnemy(target);
    if (target.kind === 'npc') return !NPC.isDormant(target) && NPC.canTarget(this, target);
    return target.id === 'player' || Combat.isCharmed(target);
  }

  _shotHitsTarget(target, shot) {
    if (!this._shotCanHit(target, shot)) return false;
    if (shot.potionId) {
      PotionEffects.apply(this, target, shot.potionId);
      this._burstAtWorld('trailspark', target.x, target.y);
      return true;
    }
    if (!shot.hostile) return this._friendlyShotHitsEnemy(target, shot);
    if (target.kind === 'npc') return NPC.hit(this, target, Date.now(), shot.damage);
    if (target.id === 'player') return this._shotHitsPlayer(shot);
    return this._damageEnemy(target, shot.damage, 'enemy');
  }

  _friendlyShotHitsEnemy(target, shot) {
    if (!Combat.isEnemy(target)) return false;
    if (shot.projectile === 'fireball' && Conditions.fireImmune(target)) return false;
    if (shot.effect === 'sleep') return Combat.applySleep(target, Date.now());
    if (shot.effect === 'charm') return Combat.applyCharm(target, Date.now());
    return this._damageEnemy(target, shot.damage, Combat.shotSource(shot));
  }

  // A monster's arrow lands: the one blow writer (creature_ai.js
  // foeBlowLands — the loss, the flinch, the shop shut, the monsters'
  // roll-up, the arrow's condition) with the packet already mitigated here —
  // the shield potion halves it at the moment of impact, worn armour soaks
  // what is left (Combat.incomingProjectileDamage) — only delivered by a shot
  // you could see coming rather than a silent drain at range.
  _rareEnemyHit(source, row) {
    const effect = row?.rareBehaviour;
    if (!effect) return;
    if (effect.polymorphDurationMs) this._applyCondition('slime_form', { durationMs: effect.polymorphDurationMs });
    if (effect.knockbackCells && source) Whirlwinds.impulse(this, this, source, performance.now(), true,
      { cells: effect.knockbackCells, anyGround: true });
    if (effect.floorShiftChance) this._rareFloorShift?.(source, row);
  }

  // Resolve the destination while the current floor stays live. A sealed
  // downward route requires its real unlock; this curse never excavates walls.
  async _rareFloorShift(source, row) {
    const chance = row?.rareBehaviour?.floorShiftChance || 0;
    if (!source || !chance || this._rareFloorShiftPending || this._hazardFallPending || this._caveFallPending
        || this.depth === Arena.DEPTH || Combat.playerDowned(this.save.energy)) return false;
    const serial = source._floorShiftSerial = (source._floorShiftSerial || 0) + 1;
    const seed = `${source.id}:floor-shift:${serial}`;
    if (fnv1a(seed) / 4294967296 >= chance) return false;
    const delta = fnv1a(`${seed}:direction`) & 1 ? 1 : -1;
    const depth = this.depth, target = depth + delta;
    if (target < 1 || target === Arena.DEPTH) return false;
    const route = delta > 0 && !DungeonProgression.ropeCanDescend(depth) ? 'elevator' : 'rope';
    if (!DungeonProgression.canUseDescent(this.save, depth, target, route)) return false;
    const point = playerWorldM(this), edge = this.tileEdgeM;
    const tx = Math.floor(point.x / edge), ty = Math.floor(point.y / edge);
    const request = this._rareFloorShiftPending = {};
    const stillHere = () => this._rareFloorShiftPending === request && this.depth === depth
      && !this._hazardFallPending && !this._caveFallPending && !Combat.playerDowned(this.save.energy)
      && Math.hypot(playerWorldM(this).x - point.x, playerWorldM(this).y - point.y) < this.cellM / 2
      && DungeonProgression.canUseDescent(this.save, depth, target, route);
    try {
      let entry = await WorldGen.loadTile.atDepth(target, tx, ty, typeof START_LAT === 'number' ? START_LAT : 0);
      if (entry?.status === 'loading') {
        await entry.promise;
        entry = WorldGen.tileCacheFor(target).get(WorldGen.tileKey(tx, ty));
      }
      if (!stillHere() || entry?.status !== 'ready') return false;
      if (!entry._spawned) {
        const ready = this._spawnCaveCreaturesSliced
          ? await this._spawnCaveCreaturesSliced(entry, tx, ty, target)
          : (this.spawnCaveCreatures(entry, tx, ty, target), true);
        if (!ready) return false;
      }
      if (!stillHere()) return false;
      const landing = HazardFalls.landing(entry, point, edge);
      if (!landing) return false;
      this.changeDepth(delta, { ...landing, descentSource: route });
      return this.depth === target;
    } catch (_) {
      return false;
    } finally {
      if (this._rareFloorShiftPending === request) this._rareFloorShiftPending = null;
    }
  }

  _shotHitsPlayer(shot) {
    if (shot.projectile === 'curse_star') {
      shot.condition = Conditions.curseDebuff(shot.curseSeed ?? shot.attackSerial ?? 0);
      shot.conditionOptions = { ...shot.conditionOptions, stack: false };
    }
    return foeBlowLands(this, shot._sourceGuard, Combat.incomingProjectileDamage(this.save, shot.damage, shot.hits),
      { mitigated: true, condition: shot.condition, conditionDurationMs: shot.conditionDurationMs, conditionOptions: shot.conditionOptions }) > 0;
  }

  // The body takes a hit: a short red flick on the character, at the INSTANT
  // a blow lands — the slime's leech, a monster's melee, an arrow striking —
  // never from the throttled "−N⚡" pop, which rolls a second of hits into one
  // number and would flash once for three bites. Two channels, both read by
  // _updatePlayerAura every frame: the sprite tint, which is invisible under
  // Phaser's Canvas fallback (setTint is a no-op there — the shiny cue and the
  // coloured icons both learned this), and the halo's red texture, a plain
  // image that reads on every renderer. A red chip also bursts off the BODY (Particles 'pain') — every one of these
  // call sites is the player being hurt, so the burst belongs here rather
  // than duplicated at each one; it is already 0 under prefers-reduced-motion
  // by burstCount's own rule. `dmg` is the actual points this blow cost — the
  // burst reads it (Particles.dmgSpeedScale) to throw a 1-point graze a short
  // distance rather than the same full-force ring a worst-case hit gets;
  // omitted it defaults to the full throw.
  // A FOE'S blow ends any shopping: a shop dialog covers the map, so a player
  // haggling while a slime leeches them would otherwise never see the fight.
  // Called at the three places an enemy reaches the player (the slime leech,
  // the monster's melee, the goblin arrow) — NOT from _flashPlayerHit, which a
  // trap's bite and bleed also go through: iron jaws are not a foe walking up.
  // Every shop dialog is kind 'shop' (makeModalShell stamps data-kind), and
  // interruption closes through the offer lifecycle, releasing deferred reads.
  _closeShopOnHit() {
    if (typeof document === 'undefined') return;
    for (const w of document.querySelectorAll('.game-modal[data-kind="shop"]')) {
      if (w.closeModal) w.closeModal('hit');
      else w.remove();
    }
  }

  _flashPlayerHit(dmg) {
    this._hitFlashUntilT = performance.now() + HIT_FLASH_MS;
    if (typeof Particles !== 'undefined' && this.playerScreen) {
      const ps = this.playerScreen();
      if (ps && isFinite(ps.x) && isFinite(ps.y)) {
        Particles.burst(this, 'pain', ps.x, ps.y + this.playerFeetNudgeY, { dmg });
      }
    }
  }

  // A blow BANKED on the body — the one place a foe's (already mitigated) hit
  // or a trap's bleed comes off the bar: floored at 0, the flinch at the
  // instant it lands, the shop shut if `closeShop`, the tiring warning, the
  // HUD. Returns what was actually lost, for the caller's throttled pop
  // accumulator. It does NOT mitigate: Combat.playerDamage stays at the
  // caller, where the blow's own shield/armour inputs are.
  _losePlayerEnergy(dmg, { closeShop = false } = {}) {
    const before = this.save.energy ?? 0;
    if (!(before > 0) || !(dmg > 0)) return 0;
    if (Conditions.damageImmune(this.save)) { this._incomingDamageFraction = 0; return 0; }
    // Hard's post-armour penalty can leave half-pips. Bank them across hits
    // (bankWhole) instead of rounding every attack into a different damage rate.
    const whole = bankWhole(this, '_incomingDamageFraction', dmg);
    if (!whole) return 0;
    Energy.set(this.save, before - whole);
    if (!this.save.energy) this._incomingDamageFraction = 0;
    const lost = before - this.save.energy;
    this._flashPlayerHit(lost);
    if (closeShop) this._closeShopOnHit();
    this._warnIfTiring(before);
    if (this.updateEnergyDOM) this.updateEnergyDOM();
    return lost;
  }

  // A THEFT BANKED — the one place a thief's snatch (Combat.incomingTheft:
  // the raven's coins, the gull's food) lands on the player. The TAKE says
  // what: `{ what: 'coins', n }` goes to _losePlayerCoins, `{ what: 'food',
  // id, n }` to _losePlayerFood. Both are the thief twins of
  // _losePlayerEnergy — the thief marked sated for the day (Combat.bankTheft),
  // the flinch at the instant it lands (_flashPlayerHit), the shop shut like
  // any hit, and the "-N" on the player's own cell (_popCellNumber, the
  // pickup's "+N" in reverse — a number on the map names its cell). Neither
  // touches energy. Returns what was taken (a count).
  _losePlayerToThief(take, thief) {
    if (!take) return 0;
    if (take.what === 'coins') return this._losePlayerCoins(take.n, thief);
    if (take.what === 'food') return this._losePlayerFood(take.id, take.n, thief);
    return 0;
  }
  // Coins off the purse: never below $0, the gold "-N".
  _losePlayerCoins(n, thief) {
    const purse = Math.max(0, Math.floor(this.save.money ?? 0));
    const taken = Math.min(purse, Math.max(0, Math.floor(n || 0)));
    if (!(taken > 0)) return 0;
    addMoney(this.save, -taken);
    if (this._theftLanded) this._theftLanded(taken, thief, `-${taken}`, UI_GOLD);
    else {
      this._flashPlayerHit?.(taken);
      this._closeShopOnHit?.();
      if (typeof persistSave === 'function') persistSave(this.save);
    }
    return taken;
  }
  // A theft LANDED (coins or food): the thief sated for the day
  // (Combat.bankTheft), the flinch, the shop shut, `text` in `ink` on the
  // player's cell, the save.
  _theftLanded(taken, thief, text, ink) {
    if (thief) Combat.bankTheft(this.save, thief);
    this._flashPlayerHit(taken);
    this._closeShopOnHit();
    if (typeof playerReachCell === 'function' && this.startWorldM && this.originPx) {
      const p = playerReachCell(this);
      this._popCellNumber(text, ink, p.cellIX, p.cellIY);
    }
    if (typeof persistSave === 'function') persistSave(this.save);
  }
  // Food out of the bag: Inventory.remove is the one bag writer (never more
  // than the stack holds), the bar rebuilt so the missing piece shows, the
  // selection preserved by Inventory.remove, and the "-N Name" in the danger
  // ink — the same tier the eat button's "+N" answers in gold.
  _losePlayerFood(id, n, thief) {
    const taken = Inventory.remove(this.save, id, Math.max(0, Math.floor(n || 0)));
    if (!(taken > 0)) return 0;
    if ((this.save.selSlot ?? -1) >= (this.save.inv || []).length) this.save.selSlot = -1;
    const name = (typeof ITEM_BY_ID !== 'undefined' && ITEM_BY_ID[id]?.name) || id;
    this._theftLanded(taken, thief, `-${taken} ${name}`, UI_DANGER_INK);
    if (this.buildInventoryDOM) this.buildInventoryDOM();
    return taken;
  }

  // The castle turrets' volley — one arrow per turret per Combat.TURRET
  // interval at the nearest enemy in range. `enemies` is _combatTick's
  // already-filtered hostile list (Combat.isEnemy, minus the caught), so a
  // turret can no more shoot a crow or a pet than the player's bow can. The
  // on-screen turret set is the same viewport box the enemies were culled
  // with, rebuilt every TURRET_SCAN_MS rather than per frame (a tile can be
  // rebuilt under us — see rebuildTileWithBin — and the short cache is what
  // keeps a swapped-in entry's turrets firing without any hook there).
  // Turret arrows join _shots and fly exactly as the player's do: same
  // stepShots, same solid-cell test, same _damageEnemy — so a turret's kill
  // drops the bounty coin the way an arrow of your own does. Only the coin:
  // the shot carries source 'turret' (Combat.turretShot), which is not a
  // player kill (Combat.isPlayerKill), so nothing past the wage is paid.
  _turretFire(now, px, py, halfSpanM, enemies, pc) {
    let scan = this._turretScan;
    if (!scan || now - scan.t > TURRET_SCAN_MS) {
      const list = [];
      this._forEachTowerNear(pc, (o) => {
        if (o.kind !== 'tower') return;
        // ONLY A CASTLE YOU HAVE TAKEN BACK FIGHTS FOR YOU. A turret is stamped
        // with its castle's footprint key (worldgen), and this is the SAME
        // isClaimedKey test the tower's own art and its light already read: an
        // unclaimed castle draws with weathered geometry materials
        // (CastleStyles.renderStyle) and contributes no light
        // (lighting.js sourceKind), so a ruin that looked dead and dark was
        // nonetheless shooting arrows at everything that walked past it. A
        // turret with no castle at all (`o.castle` null) reads unclaimed to
        // every one of those three, and holds its fire here for the same
        // reason. Claim the castle and the walls man themselves — which is
        // what makes claiming one worth the walk.
        if (!this.isClaimedKey(o.castle)) return;
        if (Math.abs(o.x - px) > halfSpanM || Math.abs(o.y - py) > halfSpanM) return;
        list.push(o);
      });
      // A house the player restored as a TURRET (houses.js BUILD_OPTIONS) is
      // one more archer on the same lane: same bow, cadence and range. Its
      // `castle` is its own id — the material family the art picked
      // (render.js _houseFrame), which is what the arrow's launch height
      // reads (Render.towerCrownHeight).
      // Raised under the Magic Hammer (Houses.isShinyHouse) it is a SHINY
      // turret: Combat.turretTick hands the flag to the shot — double damage,
      // an arrow of light.
      this._forEachHouseNear(pc, (o) => {
        if (Houses.displayRole(this.save, o) !== 'turret') return;
        if (Math.abs(o.x - px) > halfSpanM || Math.abs(o.y - py) > halfSpanM) return;
        list.push({ id: o.id, x: o.x, y: o.y, castle: o.id, shiny: Houses.isShinyHouse(this.save, o),
          blessed: Houses.isBlessedSite(this.save, o) });
      });
      scan = this._turretScan = { t: now, list };
    }
    if (!scan.list.length) return;
    const shots = Combat.turretTick(scan.list, this._turretNextT, now, enemies, this.cellM);
    for (const shot of shots) {
      shot.liftFromPx = Render.towerCrownHeight(this.textures, shot.castle) - CELL_PX / 2 - 4;
      this._shots.push(shot);
    }
  }

  // Shots in flight, drawn as a short streak along their own heading so the
  // direction they're travelling is legible at a glance (a dot would just read
  // as a floating pixel).
  _drawShots() {
    const g = this.projGfx;
    if (!g) return;
    g.clear();
    this._boltUsed = 0;
    let spearUsed = 0;
    for (const s of this._shots) {
      const spec = Combat.SHOT[s.slot];
      if (s.projectile === 'bullet') { s.dotPx = 2; s.color = 0xe2d6b4; }
      if (s.projectile === 'blight_magic') { s.dotPx = 3; s.color = 0x85e64b; }
      const head = this.worldMetersToScreen(s.x, s.y);
      // Shots travel between FOOT positions (that's where the player and every
      // creature are anchored), but drawing them down at ankle height would
      // have them skim under the bodies they're hitting. Lift the streak to
      // roughly chest height so it leaves the archer and crosses the foe.
      // A turret's arrow starts higher — up on the battlements (liftFromPx)
      // — and the player's leaves their drawn body centre (loosePlayerShot);
      // either comes down to the common chest height over the distance it was
      // aimed at (aimDistM, stamped by Combat.turretShot), so it reads as
      // loosed from the tower and landing on the foe rather than skimming
      // along the wall's foot.
      let lift = SHOT_DRAW_LIFT_PX;
      if (s.liftFromPx != null) {
        const f = s.aimDistM > 0 ? Math.min(1, s.travelledM / s.aimDistM) : 1;
        lift = s.liftFromPx + (SHOT_DRAW_LIFT_PX - s.liftFromPx) * f;
      }
      const hx = Math.round(head.x), hy = Math.round(head.y - lift);
      if (s.projectile === 'bubble_mute' || s.projectile === 'ink_blast') {
        const ink = s.projectile === 'ink_blast';
        g.fillStyle(ink ? 0x10112e : 0x46daca, ink ? 0.95 : 0.35).fillCircle(hx, hy, 5);
        g.lineStyle(1.5, ink ? 0x65528a : 0x9bfff0, 1).strokeCircle(hx, hy, 5);
        g.fillStyle(0xbaffef, ink ? 0.15 : 0.9).fillCircle(hx - 2, hy - 2, 1);
        continue;
      }
      if (s.projectile === 'curse_star' || s.projectile === 'frost_bolt') {
        const points = [], frost = s.projectile === 'frost_bolt';
        for (let i = 0; i < 10; i++) {
          const angle = i * Math.PI / 5 - Math.PI / 2, radius = i % 2 ? 2 : 6;
          points.push({ x: hx + Math.cos(angle) * radius, y: hy + Math.sin(angle) * radius });
        }
        g.fillStyle(frost ? 0x99eaff : 0xb46aff, 1).fillPoints(points, true);
        g.fillStyle(0xffffff, 0.8).fillCircle(hx, hy, 1);
        continue;
      }
      if (s.projectile === 'poison_bolt') { s.dotPx = 3; s.color = 0x8fdd42; }
      if (s.projectile === 'exploding_fireball') { s.dotPx = 5; s.color = 0xff6c21; }
      const thrownArt = MINERAL_ICON_SHEET[s.projectile]
        || (s.effect && CROP_SPRITE[s.projectile]);
      if (thrownArt) {
        const art = thrownArt;
        let sprite = this._spearPool[spearUsed];
        if (!sprite) {
          // Share the masked projectile layer, with ordinary sprite blending.
          sprite = this.add.image(0, 0, art.sheet, art.frame);
          this.boltContainer.add(sprite);
          this._spearPool.push(sprite);
        }
        spearUsed++;
        sprite.setTexture(art.sheet, art.frame).setScale(s.effect ? 0.8 : 1)
          .setVisible(true).setPosition(hx, hy).setRotation(Math.atan2(s.vy, s.vx));
        continue;
      }
      if (s.projectile === 'confusion_puff') {
        const phase = (s.travelledM || 0) * 3;
        const size = CELL_PX * 0.75;
        // A travelling puff of the same yellow confusion gas as the ground cloud.
        GasRender.paintCell(g, hx - size / 2, hy - size / 2, size, 2, 0, phase);
        continue;
      }
      if (s.projectile === 'rock') {
        // A small solid stone with a lit facet; no magic bolt halo.
        g.fillStyle(0x403e3c, 1);
        g.fillPoints([{ x: hx - 4, y: hy }, { x: hx - 2, y: hy - 3 },
          { x: hx + 2, y: hy - 3 }, { x: hx + 4, y: hy + 1 },
          { x: hx + 1, y: hy + 3 }, { x: hx - 3, y: hy + 2 }], true);
        g.fillStyle(0xa6a39a, 1);
        g.fillTriangle(hx - 2, hy - 2, hx + 2, hy - 2, hx - 1, hy + 1);
        continue;
      }
      if (s.projectile === 'musket_ball') {
        g.fillStyle(0x262930, 1);
        g.fillCircle(hx, hy, s.dotPx);
        g.fillStyle(0x9da4b0, 1);
        g.fillCircle(hx - 1, hy - 1, 1);
        continue;
      }
      if (s.dotPx) {
        // The staff bolt is a ball of light, not a streak — a bolt reads as
        // a thrown thing, an arrow as a flying line. Its radius is the shot's
        // own (stamped by Combat.spawnShot from the staff's tier, off the same
        // scale as the radius it hits with), never the spec's base dotPx; the
        // glow around it is drawn wider, but the hot core is that radius.
        this._drawBolt(s, s.color != null ? s.color : spec.color, lift);
        continue;
      }
      // The tail trails a fixed number of SCREEN pixels back along the
      // heading — the streak is a readability device, not a world-space
      // object, so it shouldn't grow or shrink with the projection.
      // A hostile arrow carries its own colour (Combat.HOSTILE_ARROW_COLOR)
      // so a shot coming AT you reads apart from one going out. A SHINY
      // turret's arrow (Combat.turretShot, `shiny`) is a streak of light: the
      // bolt's glow texture in its own gold, a soft halo on the head and a
      // fainter one trailing, under the same streak. Lighting.collectBolts
      // throws its light on the ground it crosses.
      if (s.shiny) {
        const key = this._boltGlowKey(s.color != null ? s.color : spec.color);
        this._boltGlow(key, hx, hy, SHINY_ARROW_GLOW_PX, 0.85);
        this._boltGlow(key, Math.round(hx - s.vx * spec.lenPx * 0.5), Math.round(hy - s.vy * spec.lenPx * 0.5),
          SHINY_ARROW_GLOW_PX * 0.6, 0.45);
      }
      // Fresh off the string the streak is only as long as the ground it has
      // covered, so it grows out of the shooter's centre instead of poking
      // out of their back for its first frames.
      const lenPx = s.travelledM != null ? Math.min(spec.lenPx, s.travelledM * CELL_PX / this.cellM) : spec.lenPx;
      const tailX = Math.round(hx - s.vx * lenPx), tailY = Math.round(hy - s.vy * lenPx);
      if (spec.inkPx) {
        g.lineStyle(spec.widthPx + 2 * spec.inkPx, spec.inkColor, 0.9);
        g.beginPath(); g.moveTo(tailX, tailY); g.lineTo(hx, hy); g.strokePath();
      }
      g.lineStyle(spec.widthPx, s.color != null ? s.color : spec.color, 0.9);
      g.beginPath();
      g.moveTo(tailX, tailY);
      g.lineTo(hx, hy);
      g.strokePath();
    }
    this._drawStaffCharge(g);
    this._drawMoonbeam(g);
    for (let i = spearUsed; i < this._spearPool.length; i++) this._spearPool[i].setVisible(false);
    for (let i = this._boltUsed; i < this._boltPool.length; i++) this._boltPool[i].setVisible(false);
  }

  // A soft round glow in `colour`, baked once per colour: a white-hot core
  // running out through the colour to nothing. The bolt, its trail and the
  // charging orb are all this one texture at different sizes and alphas.
  _boltGlowKey(colour) {
    const key = `bolt_glow_${(colour >>> 0).toString(16)}`;
    if (this.textures.exists(key)) return key;
    const S = BOLT_GLOW_TEX_PX;
    const tex = this.textures.createCanvas(key, S, S);
    const ctx = tex.context;
    const r = (colour >> 16) & 255, gg = (colour >> 8) & 255, b = colour & 255;
    const c = (a) => `rgba(${r},${gg},${b},${a})`;
    const grad = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.16, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.3, c(0.85));
    grad.addColorStop(0.55, c(0.32));
    grad.addColorStop(0.8, c(0.08));
    grad.addColorStop(1, c(0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);
    tex.refresh();
    return key;
  }

  // One glow from the pool, placed at screen (x, y) with radius `rPx` (the
  // texture's own edge — where it has faded to nothing).
  _boltGlow(key, x, y, rPx, alpha, container = this.boltContainer) {
    let im = this._boltPool[this._boltUsed];
    if (!im) {
      im = this.add.image(0, 0, key).setBlendMode(Phaser.BlendModes.ADD);
      this._boltPool.push(im);
    } else if (im.texture.key !== key) {
      im.setTexture(key);
    }
    // The pool serves both flying bolts and the orb held in the player's
    // hand. Reset the parent on reuse so the charge hides with the body.
    if (im.parentContainer !== container) {
      im.setDepth(12);
      container.add(im);
      container.sort('depth');
    }
    this._boltUsed++;
    im.setVisible(true).setPosition(x, y)
      .setScale(Math.max(0.01, rPx / (BOLT_GLOW_TEX_PX / 2)))
      .setAlpha(Math.max(0, Math.min(1, alpha)));
    return im;
  }

  // A staff bolt in flight: a comet. The TRAIL is where the bolt has been, in
  // world metres (so a peek drag leaves it on the street it crossed — the
  // camera rule), fading and thinning behind it; the HALO is a wide soft glow
  // that breathes quickly; the CORE is the hot centre at the bolt's own
  // drawn radius. The ground under it is lit by Lighting's `bolt` row, which
  // reads the same shot list. The tier shows three ways: the radius (dotPx,
  // boltScale), the colour (the staff's metal, shotTierColour) and how hard
  // it burns (Combat.boltGlow, on the halo and trail; the core stays hot).
  _drawBolt(s, colour, lift) {
    const key = this._boltGlowKey(colour);
    const glow = Combat.boltGlow(s.slot, s.tier);
    const trail = s._trail || (s._trail = []);
    const last = trail[trail.length - 1];
    const stepM = BOLT_TRAIL_STEP_CELLS * this.cellM;
    if (!last || Math.hypot(s.x - last.x, s.y - last.y) >= stepM) {
      trail.push({ x: s.x, y: s.y });
      if (trail.length > BOLT_TRAIL_N) trail.shift();
    }
    // A foe the bolt has just passed through (stepShots' pierce ledger,
    // `_struck`, grew since the last draw) throws a ring of sparks in the
    // bolt's colour off the bolt. Sparks only, never a Lighting.blast: a
    // blast counts in brightnessAt, and a ghost the bolt crosses must not
    // take a burn from what is only the look of the hit.
    const struck = s._struck ? s._struck.size : 0;
    if (struck > (s._sparked || 0)) {
      s._sparked = struck;
      this._burstAtWorld('trailspark', s.x, s.y,
        { colour: '#' + (colour >>> 0).toString(16).padStart(6, '0') });
    }
    const r = s.dotPx;
    const n = trail.length;
    for (let i = 0; i < n - 1; i++) {
      const p = this.worldMetersToScreen(trail[i].x, trail[i].y);
      const f = (i + 1) / n;                        // 0 oldest → 1 the head
      this._boltGlow(key, p.x, p.y - lift, r * (1.2 + 1.6 * f), 0.5 * f * f * glow);
    }
    const head = this.worldMetersToScreen(s.x, s.y);
    const hx = head.x, hy = head.y - lift;
    const t = performance.now();
    if (s._boltPhase == null) s._boltPhase = Math.random() * Math.PI * 2;   // a look, not the world
    const breathe = 0.5 + 0.5 * Math.sin(t / 70 + s._boltPhase);
    this._boltGlow(key, hx, hy, r * (5.5 + 1.2 * breathe), (0.5 + 0.25 * breathe) * glow);
    this._boltGlow(key, hx, hy, r * 2.2, 0.5 + 0.5 * glow);
  }

  // The staff's next bolt, gathering by the player's hand between shots: a
  // dot that grows from a spark to the bolt's own size (Combat.shotDotPx at
  // the staff's tier) over the beat, in the bolt's colour, and pulses once it
  // is full and waiting for a foe to come into range. Drawn AT the player
  // (playerScreen, the camera rule), at the body's drawn centre
  // (playerBodyDy) — the height a loosed bolt leaves from (loosePlayerShot).
  _drawStaffCharge(g) {
    const f = this._staffCharge;
    const tier = Gear.effectiveRelics(this.save).staff?.tier;
    if (f == null || !tier) return;
    const full = Combat.shotDotPx('staff', tier);
    const p = this.playerScreen();
    const x = Math.round(p.x + STAFF_CHARGE_HAND_DX);
    const y = Math.round(p.y + this.playerBodyDy());
    const pulse = f >= 1 ? 0.75 + 0.25 * Math.sin(performance.now() / 160) : 1;
    const r = Math.max(1, full * (0.25 + 0.75 * f) * pulse);
    // The same glow as the bolt it becomes (_drawBolt): a soft halo gathering
    // round a hot core, both growing with the charge.
    const key = this._boltGlowKey(shotTierColour('staff', tier));
    const glow = Combat.boltGlow('staff', tier);
    this._boltGlow(key, x, y, r * 3.6, (0.2 + 0.45 * f) * pulse * glow, this.playerWorldContainer);
    this._boltGlow(key, x, y, r * 2.2, (0.35 + 0.65 * f) * (0.5 + 0.5 * glow), this.playerWorldContainer);
  }

  // Every recently hurt enemy uses the same crown-seated health bar, whether
  // hit by a melee strike or a projectile.
  _drawEnemyHealth(enemies) {
    const g = this.enemyHealthGfx;
    if (!g) return;
    g.clear();
    g._huUI = true;
    const now = performance.now();
    for (const c of enemies) {
      if (!c._hurtUntilT || now >= c._hurtUntilT) continue;
      const feet = this.worldMetersToScreen(c.x, c.y);
      const screen = HeadingUp.toOverlayPt(this, feet.x, feet.y,
        SpriteLayout.creatureHealthBarTop(c.kind, SpriteLayout.creatureInstScale(c)));
      this._drawEnemyHealthBar(g, Math.round(screen.x), Math.round(screen.y),
        Combat.hpFraction(c), 0.62);
    }
  }

  // The health bar itself: a small strip floating over the foe's head — a
  // faint full-HP track with the REMAINING hit points filled over it, tinted
  // green → amber → red on the way down. Deliberately NOT the work wheel's
  // ring: the wheel is a ring that sits ON the thing being worked, health is a
  // bar in the sky above it, so a fight and a job can never be misread for
  // each other. `cx` is the bar's horizontal centre, `top` its top edge;
  // `alpha` scales the whole bar (the engaged target draws brighter than a
  // foe merely hurt in passing).
  _drawEnemyHealthBar(g, cx, top, frac, alpha) {
    const W = SpriteLayout.HEALTH_BAR_W;
    const H = SpriteLayout.HEALTH_BAR_H;
    const x = cx - Math.floor(W / 2);
    // Dark backing one pixel proud on every side — the border that keeps the
    // strip legible over pale terrain, same job as the wheel's backing disc.
    g.fillStyle(0x000000, 0.5 * alpha);
    g.fillRect(x - 1, top - 1, W + 2, H + 2);
    // Faint full-width track: how much health there ISN'T, at a glance.
    g.fillStyle(0xffffff, 0.16 * alpha);
    g.fillRect(x, top, W, H);
    if (frac > 0) {
      g.fillStyle(Combat.healthColor(frac), 0.95 * alpha);
      g.fillRect(x, top, Math.max(1, Math.round(W * frac)), H);
    }
  }

  // A floating "-N" over a foe as damage lands — individual melee strikes and
  // every bow/staff shot funnel through _damageEnemy, so they all pop the
  // same way. Spawned at the health bar (projected off the foe's own world
  // position, so a peek slides it with the foe) and drifting up into the sky
  // above it; short-lived enough that it doesn't need to track a moving
  // target. It is a `damage` toast: the one style table dresses it, so it
  // wears the same stroke and drop shadow as every other number on the map
  // rather than a hand-set style that drifts from them.
  _popDamageNumber(c, amount) {
    return this._popCreatureText(c, `-${amount}`, UI_DANGER_INK);
  }
  // Any short word ON a creature: the "-N" above, and the name of a status
  // that has just landed on it (render.js drawCreatures, off
  // Combat.flagStatus — "Sleep", "Chilled", "Psychosis", in the status's own
  // ink). Seated over the health bar like the number, in the `damage` tier.
  _popCreatureText(c, text, color) {
    if (!this.add) return;                       // headless / teardown guard
    const screen = this.worldMetersToScreen(c.x, c.y);
    // Small horizontal scatter so back-to-back numbers (a bow hit landing
    // mid-swing) read as separate hits instead of overprinting — which is
    // also why it does NOT stack: a lift would undo the scatter.
    const jitter = Math.round((Math.random() - 0.5) * 10);
    const x = Math.round(screen.x) + jitter;
    const y = Math.round(screen.y) + Math.round(SpriteLayout.creatureHealthBarTop(c.kind, SpriteLayout.creatureInstScale(c))) - 3;
    // Clip to the map viewport like every other world-anchored layer.
    this._toast(text, {
      tier: 'damage', color, x, y, anchor: screen, stack: false,
      mask: this.enemyHealthGfx?.mask,
    });
  }

  // A small, solid, half-opacity progress disc on the target cell.
  _strokeWorkRing(g, cx, cy, progress) {
    Render.drawWorkWheel(g, cx, cy, progress);
  }

  // Apply damage to an enemy from any source (a shot, or the melee wheel).
  // Returns true if that blow killed it. `_hurtUntilT` is what keeps the
  // floating health bar up for a few seconds after the hit; `_lastDamagedT`
  // feeds the existing 20-minute regen in wanderCreatures, so a foe you wound
  // and abandon does heal back up. `source` names the killer for
  // resolveDefeat (Combat.isPlayerKill): 'player' unless a shot says otherwise.
  _damageEnemy(c, amount, source = 'player', options = {}) {
    if (c._rareIllusion && amount > 0) { c._illusionUntil = 0; c.dead = true; c._hp = 0; return true; }
    if (!(amount > 0)) return false;
    // Replicated world damage belongs to one nearby publisher. Gate before
    // HP, wake-up, provocation and death side effects on the other copies.
    if (typeof Multiplayer !== 'undefined' && !Multiplayer.shouldApplyDamage(this, c, source)) return false;
    const dealt = Combat.damageDealt(c, amount, Combat.isEnvironmentSource(source) ? { bypassArmor: true } : options);
    const left = Combat.hp(c);
    // Publish own-side hits and the elected client's world damage;
    // a peer's hit is never passed on.
    if (dealt > 0 && typeof Multiplayer !== 'undefined') Multiplayer.reportHit(this, c, dealt, source);
    // Moss hides us until we strike this creature. Environmental damage and
    // allied attacks do not reveal us; a fresh blessing hides us again.
    if (source === 'player' && dealt > 0 && Shrines.leverActive(this.save, 'hidden')) {
      c._mossProvokedUntil = this.save.boonUntil.hidden;
    }
    // A provoked-only zone's foe (EnemyHabitats.PROVOKED_ONLY — the mushroom
    // grove) turns on whoever's side struck it: the player's, or a peer's.
    if (dealt > 0 && (Combat.isSharedHit(source) || Combat.isPeerHit(source))) c._provoked = true;
    // A struck lair guard hunts at once, wherever its notice ring is: the
    // leash hysteresis (Lairs.guardState `_hunting`) carries the chase and
    // ends it at the leash like any other.
    if (dealt > 0 && c.lair && (Combat.isSharedHit(source) || Combat.isPeerHit(source))) c._hunting = true;
    // Asked BEFORE the stamp below, which is what makes it "was it already
    // charging" rather than "is it a slime".
    const wasCharging = slimeCharging(c);
    c._lastDamagedT = Date.now();
    // TURN NOW. A struck slime charges (slimeCharging), but the charge is only
    // read when it chooses its next hop, and its beat is the longest in the
    // game — so without this it finishes ambling away for up to 7.5 s before it
    // reacts to being stabbed. Only on the FIRST hit of a charge: the melee
    // wheel lands a blow a SECOND, and re-choosing on every blow would restart
    // the hop it is part-way through each time, leaving a slime under constant
    // fire twitching on the spot instead of closing.
    if (!wasCharging && c.kind === 'slime') c._nextChooseT = 0;
    // Nothing here about Home's rout: a foe hit at the doorstep is a foe
    // INSIDE Home's ring, and the ring itself is what routs it now
    // (wanderCreatures' `_wardFrom` latch). This carried a second copy
    // of that test — homeWorldPos, HOME_R, Combat.isEnemy — for the case where
    // the ward was a bare radius and only a blow could extend it.
    const now = performance.now();
    c._hurtUntilT = now + ENEMY_HEALTH_RING_MS;
    // Damage numbers. Accumulate-and-beat rather than pop-per-call: a shot
    // arrives as one whole payload, but the melee wheel calls this every
    // frame with a fraction of a point — see DMG_POPUP_BEAT_MS. The kill blow
    // flushes whatever the throttle was still holding, so the numbers a fight
    // shows always sum to the HP it took.
    c._dmgPopupAccum = (c._dmgPopupAccum || 0) + dealt;
    const dead = left <= 0;
    if (dead || now >= (c._dmgPopupNextT || 0)) {
      const n = Math.round(c._dmgPopupAccum);
      if (n >= 1) {
        this._popDamageNumber(c, n);
        // Subtract, don't zero: the rounding error carries into the next beat
        // instead of quietly inflating what a long fight claims to have dealt.
        c._dmgPopupAccum -= n;
        c._dmgPopupNextT = now + DMG_POPUP_BEAT_MS;
      }
    }
    if (!dead) {
      // A BLOW divides a splitting slime (creature_ai.js enemySplit — the
      // roster row's ability); the ground's damage (lava, light, a burn) does
      // not, or a burning slime would divide itself every tick. The striker's
      // side is whoever dealt it: a shot's origin when the caller says, else
      // the player's feet.
      // A peer's hit divides nothing here: its halves would be ids only this
      // client minted, seated off this player's feet.
      if (dealt > 0 && !Combat.isEnvironmentSource(source) && !Combat.isPeerHit(source)) {
        const from = options.from || this.playerM || { x: c.x - 1, y: c.y };
        if (enemySplit(this, c, from.x, from.y, now) && now >= (this._splitFlashT || 0)) {
          this._splitFlashT = now + 2500;
          this.flashAtWorld('The slime splits!', c.x, c.y);
        }
      }
      return false;
    }
    // A BOSS PIECE whose fall is not a kill (the serpent's head —
    // scene_boss.js _bossPieceFelled) is handed to its fight; resolveDefeat
    // never sees it, so it is neither caught nor announced as a kill.
    if (this._bossPieceFelled?.(c, source)) return true;
    this.resolveDefeat(c, source);
    return true;
  }

  // One strike, never a work item. The scene clock survives target changes;
  // every attempt checks the live position and allegiance before spending it.
  startCombat(victim, opts = {}) {
    if (victim && typeof Visibility !== 'undefined' && Visibility.hidden(this, victim.x, victim.y)) return false;
    if (Combat.playerDowned(this.save?.energy) || Conditions.attacksBlocked(this.save)) return false;
    if (this.isShadowActive()) {
      if (!opts.auto) {
        const ps = this.playerScreen();
        this.flash('The shadows hold your arm.', ps.x, ps.y + this.playerBodyDy());
      }
      return false;
    }
    const hive = typeof Hives !== 'undefined' && Hives.active(this.save, victim);
    if ((!Combat.isEnemy(victim) && !hive) || !Gear.meleeActive(this.save)
        || this.save.caught?.includes(victim.id)) return false;
    const c = victim;
    const now = performance.now();
    const { x: px, y: py } = playerWorldM(this);
    const inSwing = Combat.inMeleeReach(c.x, c.y, px, py, this.cellM, Gear.activeWeapon(this.save),
      hive ? Hives.meleeReachPadM(c, this.cellM) : 0);
    if (inSwing && now >= (this._nextBlowT ?? 0)) {
      this._toolActionStory('sword');
      this._nextBlowT = now + Combat.meleeIntervalMs(Gear.activeWeapon(this.save), isRiding(this.save)) * Combat.playerAttackIntervalMul(this.save);
      const weapon = Gear.activeWeapon(this.save);
      const equipped = this.save.relics?.[weapon];
      const dx = c.x - px, dy = c.y - py;
      const d = Math.hypot(dx, dy);
      this._swing = { startT: now, dir: d ? { x: dx / d, y: dy / d } : { x: 0, y: 1 },
        weapon: equipped ? weapon : 'sword', reachCells: Combat.meleeReachM(1, weapon),
        texture: equipped ? this._toolTexture(weapon, equipped.tier) : null,
        frame: equipped && typeof SelectedItemArt !== 'undefined'
          ? (SelectedItemArt.relics[weapon]?.[equipped.tier]?.frame ?? 0) : 0 };
      const blow = (Combat.meleeSwingDamage(this.save.relics, this._attackMul(), this.save.playerClass, Gear.activeWeapon(this.save), isRiding(this.save))
        + this._attackFlat('melee')) * PotionEffects.meleeMul(this.save);
      if (hive) {
        Hives.damage(this, c, blow);
        return true;
      }
      const hpBefore = Combat.hp(c);
      const felled = this._damageEnemy(c, blow);
      // THE VAMPIRE RING (jewelryMeleeLifesteal): a share of what the blow
      // took comes back as energy, banked to whole points — never from the
      // undead (Combat.lifestealHeal), never past the bar's max.
      const drink = bankWhole(this, '_lifestealFraction',
        Combat.lifestealHeal(jewelryMeleeLifesteal(this.save), hpBefore - Combat.hp(c), c));
      if (drink > 0) {
        Energy.set(this.save, (this.save.energy ?? 0) + drink, Energy.maxEnergy(this.save));
        this.updateEnergyDOM?.();
      }
      if (felled) return true;
      // A LIT TORCH (isTorchActive) SETS THE FOE ALIGHT — Combat.ignite,
      // the `burning` row of Conditions.DEFINITIONS, as the player's own
      // kill. The blow lands first; the fire takes on what is left.
      if (this.isTorchActive() || this.isEvertorchActive()) Combat.ignite(c, now, 'player');
      return true;
    }
    return false;
  }

  // The kill payload — drops, bounty, quest tick, shiny fanfare. Every route
  // to a dead creature funnels through here (the tap-hunt wheel in interact.js,
  // a melee strike, a killing bow/staff shot, a pet's bite, a turret arrow)
  // so they can't pay out differently.
  //
  // `source` is WHO felled it. The BOUNTY is paid on every death, as a coin on
  // the ground (_dropBountyCoin); everything past it — the kind's drop, the
  // elite badge and roll, the monster treasure roll, the quest tick, the shiny
  // bonus — only when Combat.isPlayerKill(source): the player or their pet. A
  // castle turret's kill leaves the coin and nothing else.
  resolveDefeat(victim, source = 'player') {
    if (victim._rareIllusion) { this._damageEnemy(victim, 1, source); return; }
    // Every defeat path (a pet's bite, a peer's kill, the player's blow) meets
    // the boss-piece gate here: a serpent head is beaten, never caught.
    if (this._bossPieceFelled?.(victim, source)) return;
    const save = this.save;
    save.caught = save.caught || [];
    if (save.caught.includes(victim.id)) return;
    save.caught.push(victim.id);
    // An own-side kill is announced to nearby players, whose copies die with
    // it whatever HP they show (Multiplayer.reportKill; a no-op offline).
    if (typeof Multiplayer !== 'undefined') Multiplayer.reportKill(this, victim, source);
    // A GARRISON GUARD DOWN may open its citadel (_checkCitadelClaims: every
    // guard of a live battle defeated) — whoever felled it. In a shared battle
    // a peer's kill counts too: the claim is a fact about the castle in THIS
    // save, earned by being in the battle that cleared it, not a kill
    // credited to anyone, so it sits here and not among KILL_LEDGERS.
    if (victim.lair) this._checkCitadelClaims?.();
    // A PEER'S KILL (Combat.isPeerHit) is marked dead and nothing more —
    // the killer's client paid the coin and the rest — UNLESS this client's
    // own side helped (Multiplayer.assisted: an own-side blow within
    // ASSIST_MS). An assist spawns the kill's loot here too (coin, drop,
    // elite / treasure roll) but never its ledger credit: KILL_LEDGERS below
    // are told only of this client's own kills.
    const peer = Combat.isPeerHit(source);
    const assist = peer && typeof Multiplayer !== 'undefined' && Multiplayer.assisted(victim);
    if (peer && !assist) { persistSave(save); return; }
    const mine = Combat.isPlayerKill(source) || assist;
    // WHAT A KILL DROPS is the kind's own row (SpriteLayout.CREATURE_BEHAVIOUR
    // `drop`), not a ternary here: game drops a body part, and an ENEMY pays a
    // bounty instead — which is Combat's question, asked just below.
    // An ENEMY may carry one too (the goblin trapper's Magic Trap), and it is
    // paid ON TOP of the wage below, never instead of it.
    const dropId = mine ? SpriteLayout.creatureDrop(victim.kind) : null;
    if (dropId) {
      this.addToInv(dropId, 1);
      const item = ITEM_BY_ID[dropId];
      this.flashLoot(`+1 ${item?.name || dropId}`, UI_GOLD, 1, dropId);
    }
    if (Combat.isEnemyKind(victim.kind)) {
      // Every enemy kill pays a bounty (enemyBounty — derived from the kind's
      // HP plus a depth climb). The SURFACE SLIME draws one too, because this
      // branch asks Combat what an enemy is rather than asking the cave-monster table.
      // It is NOT credited: it falls as one coin on the foe's cell carrying
      // the whole amount, and the coin tap (interact.js 'coindrop') pays it
      // and pops the real number there.
      // A SPLIT slime's halves pay by share (creature_ai.js enemySplit): the
      // lineage sums to one slime's wage however many pieces it fell in.
      const coins = Combat.enemyBounty(victim.kind, this.depth, Combat.powerMul(victim) * (victim._splitShare ?? 1));
      if (coins > 0) this._dropBountyCoin(victim, coins);
      const name = Combat.monster(victim.kind)?.name || 'Slime';
      const elite = Combat.isElite(victim);
      if (mine) this.flashAtWorld(assist ? `🤝 ${name} slain — assist` : `⚔️ ${name} slain`, victim.x, victim.y);
      if (!mine) {
        // A turret's (or any non-player) kill: the coin is the whole payout.
      } else if (elite) {
        // First discovery adds a memory; every kill pays one signature drop.
        if (this._bankDiscovery(victim.kind, `slaying an elite ${name}`)) {
          this.flashShiny(0, true, '✨ ELITE SLAIN ✨');
        }
        grantTreasureRoll(this, save, this.viewCenterX, this.viewCenterY - 24, '💀',
          Combat.ELITE_TREASURE_CONTEXT,
          { monsterKind: victim.kind, eliteRank: victim.eliteRank,
            ceremony: { kind: 'treasure', header: `${Combat.eliteRank(victim).label} slain`,
                        sub: `The ${name} falls. What it guarded is yours.` } });
      } else if (Combat.isMonster(victim.kind) && Combat.spawnsUnderground(victim.kind)
                 && Math.random() < Combat.MONSTER_TREASURE_CHANCE) {
        // One in ten plain cave monsters also drops a buried-treasure roll —
        // the same table an X pays, so a lucky kill reads as finding one.
        // Underground only (a cave kind — not the night's ghost); see
        // MONSTER_TREASURE_CHANCE.
        grantTreasureRoll(this, save, this.viewCenterX, this.viewCenterY - 24, '💀');
      }
    } else if (mine && !dropId) {
      // Nothing defeatable reaches here today — interact.js sends only slimes,
      // crows and deer down the hunt wheel, and the other two routes only ever
      // carry enemies. A kind that ever did would otherwise die in silence.
      this.flashAtWorld(`${victim.kind} defeated`, victim.x, victim.y);
    }
    // Who is told (KILL_LEDGERS): Maud's archer, the fire-breath demon, the
    // castle's board, the guild bounty — each judging the credit by
    // Macros.slainByPlayer (the wage above was paid either way).
    if (!peer) for (const tell of KILL_LEDGERS) tell(this, victim, source);
    persistSave(save);
    // Rare shiny deer / crow — hunted fauna drop their product (meat /
    // feather), so there's no live shiny animal to keep, but the shiny find
    // still pays the 10× money + memory with fanfare.
    if (victim.shiny && dropId) {
      this.awardShinyBonus(victim.kind, this.viewCenterX, this.viewCenterY - 60);
    }
  }

  // A kill's bounty, left ON THE GROUND: one coin at the centre of the foe's
  // cell in the tile that holds it, carrying the whole `amount` — the same
  // entry.coinDrops lane the coin bursts and cave coins ride (render.js draws
  // it, interact.js 'coindrop' pays `amount` and pops it on the cell), at any
  // depth since WorldGen.tileCache is the current level's. Session state like
  // every unseeded coin: no expiresAt (it waits for you), no save entry, and
  // the id is the dead foe's own, which it only ever has once. A tile REBUILT
  // under it carries coinDrops across (rebuildTileWithBin). Returns the coin,
  // or null when the foe's tile isn't loaded.
  _dropBountyCoin(victim, amount) {
    const edge = this.tileEdgeM;
    const tx = Math.floor(victim.x / edge), ty = Math.floor(victim.y / edge);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    if (!entry) return null;
    const N = entry.cellsPerEdge || this.cellsPerTile;
    const cellSizeM = edge / N;
    let cx = Math.floor((victim.x - tx * edge) / cellSizeM);
    let cy = Math.floor((victim.y - ty * edge) / cellSizeM);
    // NEVER ON A ROAD OR IN A YARD (the coin rule — COIN_BURST_LIFE_MS's
    // note above, the same shared spawn rule _coinCellsNearPlayer uses for a
    // coin at the player's own feet): a foe felled off legitimate ground
    // leaves its coin on the nearest THE SPAWN GATE allows (a 'minor' spawn),
    // within three cells. Not just the road band: every hard spawn reason counts.
    const spawnOpts = { roadMask: entry.roadMask, quiet: entry.quietMask, spawnWhy: entry.spawnWhy, gameplayTiers: entry.gameplayTiers };
    const blocked = (x, y) => !WorldGen.isSpawnCell(entry.grid, N, N, x, y, spawnOpts, 'minor');
    if ((this.depth || 0) === 0 && entry.grid && cx >= 0 && cy >= 0 && cx < N && cy < N && blocked(cx, cy)) {
      const seat = WorldGen.nearestRingCell(cx, cy, 1, 3, (x, y) => x >= 0 && y >= 0 && x < N && y < N && !blocked(x, y));
      if (seat) { cx = seat.ix; cy = seat.iy; }
    }
    const coin = {
      kind: 'coindrop',
      x: tx * edge + (cx + 0.5) * cellSizeM,
      y: ty * edge + (cy + 0.5) * cellSizeM,
      id: `bounty_${victim.id}`,
      amount,
    };
    (entry.coinDrops = entry.coinDrops || []).push(coin);
    return coin;
  }

  // The wheel that BLOCKS things — taps, the body's footsteps, the walk home.
  // Automatic work can continue in the background without swallowing taps.
  // Melee never enters this queue.
  _busyWheel() {
    const wp = this._workProgress;
    return this._wreckRepair || ((wp && !wp.auto) ? wp : null);
  }

  // --- Work-progress wheel (rock-break / tree-chop / fish / defeat / catch) ---
  // `trackCreature` (optional): a moving target (e.g. a deer/crow being hunted)
  // whose position the wheel follows and whose escape ABORTS the action. Unlike
  // startCatchProgress' `flee`, the wheel does NOT drive the creature — its own
  // wander/flee AI does — track just re-anchors the wheel over it and cancels if
  // it slips out of reach. Omit it for static targets (rock / tree / fish).
  startWorkProgress(worldX, worldY, onComplete, durationMs = 3000, energyRefund = 0, toolSlot = null, trackCreature = null) {
    if (Combat.playerDowned(this.save.energy)) return false;
    this._setWorkProgressIcon(toolSlot);
    this._barehandMutter?.(toolSlot, worldX, worldY);
    durationMs = Gear.workDurationMs(this.save, durationMs, Date.now(), toolSlot);
    this._workProgress = { worldX, worldY, onComplete, durationMs, energyRefund, toolSlot, startT: performance.now(), track: trackCreature };
    this._syncWorkActionLabel?.();
  }
  // A single persistent note follows the player's head for the whole job —
  // and, on an empty bar, reads PLAYER_DOWNED_LABEL until the player is back
  // on their feet. It shares normal map-note typography, without toast
  // drift/fade timers.
  _syncWorkActionLabel() {
    const text = Combat.playerDowned(this.save?.energy) ? PLAYER_DOWNED_LABEL
      : WORK_ACTION_LABELS[this._workProgress?.toolSlot];
    const ps = this.playerScreen?.();
    if (!text || !ps || !Number.isFinite(ps.x) || !Number.isFinite(ps.y)) {
      this._workActionLabel?.setVisible(false);
      return;
    }
    if (!this._workActionLabel) {
      const S = TOAST_TIER.note;
      this._workActionLabel = this.add.text(0, 0, '', {
        ...phaserFontUI(S.font), color: UI_INK, stroke: UI_SHADOW,
        strokeThickness: S.stroke, padding: { x: S.pad, y: S.padY },
        shadow: { ...S.shadow, color: UI_SHADOW, fill: true, stroke: true },
      }).setOrigin(0.5, 1).setDepth(S.depth);
      this._workActionLabel._huUI = true;
      this.events.once('shutdown', () => {
        this.cancelWorkProgress();
        this._workActionLabel = null;
      });
    }
    const label = this._workActionLabel;
    if (label.text !== text) label.setText(text);
    const at = HeadingUp.toOverlayPt(this, ps.x, ps.y, -ENERGY_POP_HEAD_PX - 22);
    label.setPosition(clampTextX(Math.round(at.x), label.width, W), Math.round(at.y)).setVisible(true);
  }
  // The grunt a bare-handed job starts with (BAREHAND_MUTTERS), on the job's
  // cell. Answered HERE, beside the badge, for the same reason the badge is:
  // every wheel starter passes its tool slot through startWorkProgress, so no
  // call site can forget it. A slot the player owns at any tier says nothing;
  // so does a wheel with no work tool (a catch, a fight, a dig in a cave wall
  // passes 'pickaxe' and grunts like the rest — the rung is the same).
  _barehandMutter(toolSlot, worldX, worldY) {
    if (!toolSlot || !BAREHAND_MUTTER_TOOLS.includes(toolSlot)) return false;
    if ((this.save?.relics?.[toolSlot]?.tier || 0) > 0) return false;
    if (!this.startWorldM || typeof worldMetersToAbsCell !== 'function') return false;
    const c = worldMetersToAbsCell(this, worldX, worldY);
    const n = this._barehandMutterN = (this._barehandMutterN | 0) + 1;
    this._popCellNumber(BAREHAND_MUTTERS[(n - 1) % BAREHAND_MUTTERS.length], UI_DANGER_INK, c.cellIX, c.cellIY);
    return true;
  }
  // Resolve the actual owned tool art once per job. The work renderer swings
  // this image at the target; no owned tool means the generic melee sweep.
  _setWorkProgressIcon(toolSlot) {
    this._workProgressToolKey = null;
    this._workProgressIcon?.setVisible(false);
    if (!toolSlot) return;
    const tier = this.save.relics?.[toolSlot]?.tier;
    if (!tier) return;
    this._workProgressToolKey = this._toolTexture(toolSlot, tier);
  }
  // Texture key for a wheel tool's art at `tier`, queuing the load the first
  // time it is asked for (null when the slot has no art). Every wheel tool's
  // sheet is 16 px frames with the plain icon on frame 0 — the 32×16 tool
  // sheets and the net's single 16×16 alike — so one framing covers them.
  _toolTexture(slot, tier) {
    // Selected gear shares the preloaded item sheet; its frame travels with
    // the swing, avoiding one texture/load per material tier.
    const selected = typeof SelectedItemArt !== 'undefined' && SelectedItemArt.relics[slot]?.[tier];
    if (selected) return selected.sheet;
    const path = gearAssetPath('relic', slot, tier);
    if (!path) return null;
    const key = `wheeltool:${path}`;
    if (!this.textures.exists(key)) {
      this._toolTexQueued = this._toolTexQueued || new Set();
      if (!this._toolTexQueued.has(key)) {
        this._toolTexQueued.add(key);
        this.load.spritesheet(key, path, { frameWidth: 16, frameHeight: 16 });
        this.load.start();
      }
    }
    return key;
  }
  // Death cancels jobs and attack visuals without completing or refunding work.
  _stopDownedActions() {
    if (!Combat.playerDowned(this.save?.energy)) return false;
    if (this._workProgress) this.cancelWorkProgress();
    this._autoMineKey = null;
    this._swing = null;
    this._staffCharge = null;
    this._meleeWeaponSprite?.setVisible(false);
    this.swordSwingGfx?.clear();
    return true;
  }

  // Clear the wheel WITHOUT refunding energy. Used by the completion path and
  // test helpers — the work actually finished, so the up-front spend was earned.
  // Always releases a fleeing catch target so it resumes normal wandering —
  // from WHERE THE WHEEL LEFT IT: the flee wrote its x/y directly, so the hop
  // it was in when the catch began is dropped (Combat.cancelCreatureAction),
  // or wanderCreatures' step lerp would pull it back along that stale hop.
  cancelWorkProgress() {
    const fled = this._workProgress?.flee;
    if (fled) { fled._beingCaught = false; Combat.cancelCreatureAction(fled); }
    this._workProgress = null;
    this._workActionLabel?.setVisible(false);
    this._workProgressGfx?.clear();
    this._workToolGfx?.clear();
    this._workProgressIcon?.setVisible(false);
    this._workProgressToolKey = null;
  }
  // Player bailed on an in-flight mine/chop/cast (any tap aborts the wheel).
  // Refund the energy that was charged up-front when the action started, so
  // cancelling costs nothing, then clear. Clamp to max in case energy changed
  // (e.g. offline rest fired while the tab was backgrounded mid-wheel).
  abortWorkProgress() {
    const wp = this._workProgress;
    if (wp && wp.energyRefund > 0) {
      const before = this.save.energy ?? 0;
      Energy.set(this.save, before + wp.energyRefund, this.getMaxEnergy());
      // The spend popped a "−N⚡" on the cell when the wheel started; hand it
      // back on the same cell, or the bar climbing on its own reads as a bug.
      const refunded = this.save.energy - before;
      if (refunded > 0 && typeof worldMetersToAbsCell === 'function' && this.startWorldM && this.originPx) {
        const c = worldMetersToAbsCell(this, wp.worldX, wp.worldY);
        this._popEnergy(refunded, { ix: c.cellIX, iy: c.cellIY });
      }
      this.updateEnergyDOM();
    }
    // Tapping to bail on an underground auto-mine pauses the body's pursuit of
    // the target so the player can do something else; the next steer (GPS fix,
    // stick, keyboard) clears the pause and resumes following.
    if (this._autoMineKey) {
      this._followPaused = true;
      this._autoMineKey = null;
    }
    this.cancelWorkProgress();
  }
  // The visible slash to go with a sword swing — a short arc drawn near the
  // player's chest, swept toward whatever it's engaged with. Player-anchored
  // (drawn about scene.playerScreen() + playerBodyDy(), the body — never the
  // viewport centre) rather than world-anchored, unlike every other
  // combat visual here (shots, health bars): this reads as coming FROM the
  // player, not landing at a world point.
  _drawSwordSwing() {
    const g = this.swordSwingGfx;
    if (!g) return;
    g.clear();
    this._meleeWeaponSprite?.setVisible(false);
    const sw = this._swing;
    if (!sw) return;
    const screenSwing = HeadingUp.active(this)
      ? { ...sw, dir: HeadingUp.toScreenVec(this, sw.dir.x, sw.dir.y) } : sw;
    const pose = Render.meleePose(screenSwing, performance.now(), sw.weapon || 'sword',
      (sw.reachCells ?? Combat.meleeReachM(1, sw.weapon)) * CELL_PX);
    if (!pose) { this._swing = null; return; }
    const ps = this.playerScreen();
    const cx = ps.x, cy = ps.y + this.playerBodyDy();
    Render.drawMelee(g, pose, cx, cy);
    if (sw.texture && this.textures.exists(sw.texture)) {
      if (!this._meleeWeaponSprite) {
        this._meleeWeaponSprite = this.add.image(0, 0, sw.texture, sw.frame ?? 0).setDepth(12);
        this.playerWorldContainer.add(this._meleeWeaponSprite);
        this.playerWorldContainer.sort('depth');
      }
      // The existing icons point northeast, with the grip at bottom-left.
      const { handRadius, grip, scale } = Render.meleeWeaponPose(pose);
      this._meleeWeaponSprite.setTexture(sw.texture, sw.frame ?? 0).setVisible(true)
        .setOrigin(grip, 1 - grip).setScale(scale)
        .setPosition(cx + Math.cos(pose.angle) * handRadius,
          cy + Math.sin(pose.angle) * handRadius)
        .setRotation(pose.angle + Math.PI / 4).setAlpha(pose.alpha);
    }
  }

  _drawWorkProgress() {
    // The head note is synced BEFORE the downed bail-out: cancelling the wheel
    // hides it, and the next frame must bring it back reading "fainted".
    const downed = this._stopDownedActions();
    this._syncWorkActionLabel?.();
    if (downed) return;
    this._drawSwordSwing();
    this._drawWatering?.();
    const wp = this._workProgress;
    if (!wp) return;
    if (wp.flee && Conditions.attacksBlocked(this.save)) return;
    const now = performance.now();
    // Stuck-wheel watchdog. A wheel always resolves at wp.durationMs (complete,
    // fail, or cancel), so one that has outlived that by a wide margin is
    // orphaned — e.g. its completion / flee / track code threw (the update loop
    // is kept alive by _reportLoopError, so a per-frame throw won't surface),
    // leaving _workProgress set forever. That makes the interact.js work-progress
    // tap guard swallow EVERY tap, which reads as "taps randomly stopped
    // working". Force-clear it here, at the very top — above the flee/track
    // blocks that might be the thing throwing — so the loop self-heals within a
    // few seconds. Generous +8s margin so a legitimately long bare-hands wheel
    // (9s) is never cut short.
    if (now - (wp.startT || now) > (wp.durationMs || 3000) + 8000) {
      try { console.warn('[wheel] watchdog cleared an orphaned work wheel after',
        Math.round(now - (wp.startT || now)), 'ms (dur', wp.durationMs, ')'); } catch (_) {}
      this.cancelWorkProgress();
      try { this.flash?.('(cleared a stuck action)', this.viewCenterX, this.viewCenterY - 60); } catch (_) {}
      return;
    }
    const tracked = wp.flee || wp.track;
    if (tracked && typeof Visibility !== 'undefined' && Visibility.hidden(this, tracked.x, tracked.y)) {
      this.cancelWorkProgress();
      return;
    }
    // Fleeing catch target: it backs away from the player at FLEE_MPS while the
    // wheel runs. If it stays outside the player's reach long enough the catch
    // fails. The wheel anchor (worldX/Y) follows the creature so it stays drawn
    // over it.
    if (wp.flee) {
      const c = wp.flee;
      const dt = Math.min(0.1, (now - (wp._lastT ?? wp.startT)) / 1000);
      wp._lastT = now;
      const { x: px, y: py } = playerWorldM(this);
      let dx = c.x - px, dy = c.y - py;
      let dist = Math.hypot(dx, dy);
      if (dist < 0.001) { dx = 1; dy = 0; dist = 1; }   // degenerate — pick a heading
      // Butterflies bolt 2.7× faster than other fauna while the net wheel runs
      // — every colour variant (SpriteLayout.baseKind), not just the azure one.
      // Shiny animals use their reduced escape bonus while being caught.
      const isButterfly = SpriteLayout.baseKind(c.kind) === 'butterfly';
      const shinyFast = Combat.shinySpeedMul(c, true);
      // An ENEMY flees no faster than its own roster walk (a rooted plant,
      // speed 0, cannot run at all); an animal, its CREATURE_BEHAVIOUR top.
      const roster = EnemyRoster.get(c.kind);
      const top = roster ? (roster.movement?.speedMetersPerSecond ?? 0) : SpriteLayout.creatureMaxMps(c.kind);
      const FLEE_MPS = Math.min(isButterfly ? 5.4 : 2, top) * shinyFast;
      // Moss also conceals the catch: fauna and pets do not flee the net; nor
      // does an animal the Sugar Potion calmed (Combat.isCalm).
      if (!Shrines.leverActive(this.save, 'hidden') && !Combat.isCalm(c)) {
        const nx = c.x + (dx / dist) * FLEE_MPS * dt;
        const ny = c.y + (dy / dist) * FLEE_MPS * dt;
        if (EnemySpawns.homeFaunaAllows(this, c, nx, ny)) {
          c.x = nx; c.y = ny;
        }
      }
      wp.worldX = c.x; wp.worldY = c.y;
      // Escape: once the animal has been OUTSIDE the player's reach (the lit
      // interaction range — same radius the tap-gate uses) for a continuous
      // grace window, the catch FAILS. Re-entering reach resets the timer.
      // cancelWorkProgress() does NOT refund the up-front energy, so a getaway
      // costs the player the attempt. Normal animals get a 1 s grace;
      // butterflies flee faster but get 2 s, then keep bolting away from the
      // player for 2 minutes (see wanderCreatures' _escapingUntil handling).
      // Out-of-reach uses the SAME lit-cell test as the reach silhouette
      // (coords.js cellInReach) so a catch only fails once the target sits on a
      // visibly-UNLIT cell — measuring raw centre-to-centre distance instead
      // drifted from the lit diamond, failing catches while the animal was
      // still plainly inside the player's lit range.
      const fc = worldMetersToAbsCell(this, c.x, c.y);
      const outOfRange = (typeof cellInReach === 'function')
        ? !cellInReach(this, fc.cellIX, fc.cellIY)
        : ((c.x - px) ** 2 + (c.y - py) ** 2) > (reachRadiusM(this)) ** 2;
      const graceMs = isButterfly ? 2000 : 1000;
      if (outOfRange) {
        wp._outSinceT = wp._outSinceT ?? now;
        if (now - wp._outSinceT >= graceMs) {
          const onFail = wp.onFail;
          if (isButterfly) c._escapingUntil = now + 120000;   // 2 min of post-catch fleeing
          this.cancelWorkProgress();         // clears _beingCaught; keeps energy spent
          if (onFail) onFail();
          return;
        }
      } else {
        wp._outSinceT = null;                // back in reach — reset grace
      }
    }
    // Tracked defeat target (deer / crow / slime hunt): the creature moves under
    // its OWN wander/flee AI, not the wheel. Keep the wheel drawn over it, and
    // abort the hunt if it escapes the player's reach for a short grace window.
    if (wp.track) {
      const c = wp.track;
      wp.worldX = c.x; wp.worldY = c.y;        // follow the target
      // Use the lit-cell test (coords.js cellInReach), identical to the reach
      // silhouette, so a hunt only fails once the target is on a visibly-unlit
      // cell. The old raw centre-to-centre circle was tighter than the lit
      // diamond, so a crow still sitting inside the lit range read as "got
      // away" while it hadn't visually left it.
      const tc = worldMetersToAbsCell(this, c.x, c.y);
      const feet = playerWorldM(this);
      const outOfRange = (typeof cellInReach === 'function')
        ? !cellInReach(this, tc.cellIX, tc.cellIY)
        : ((c.x - feet.x) ** 2 + (c.y - feet.y) ** 2) > (reachRadiusM(this)) ** 2;
      if (outOfRange) {
        wp._outSinceT = wp._outSinceT ?? now;
        if (now - wp._outSinceT >= 1000) {     // 1 s grace — matches the catch wheel
          const wasAuto = wp.auto;
          this.cancelWorkProgress();
          // Only a deliberately chosen hunt reports the getaway.
          if (!wasAuto && this.flash) this.flashAtWorld('It got away.', c.x, c.y);
          return;
        }
      } else {
        wp._outSinceT = null;
      }
    }
    const dur = wp.durationMs || 3000;
    const elapsed = now - wp.startT;
    if (elapsed >= dur) {
      const cb = wp.onComplete;
      this.cancelWorkProgress();
      cb();
      return;
    }
    const progress = elapsed / dur;
    // A static work wheel stays in its cell; a CREATURE's (a catch's fleeing
    // animal, a hunt's quarry) rides the creature itself, on its body
    // (SpriteLayout.creatureWheelDy), so it never lags a cell behind.
    const mover = wp.flee || wp.track;
    let cx, cy;
    if (mover) {
      const feet = this.worldMetersToScreen(mover.x, mover.y);
      const screen = HeadingUp.toOverlayPt(this, feet.x, feet.y,
        SpriteLayout.creatureWheelDy(mover.kind, SpriteLayout.creatureInstScale(mover)));
      cx = Math.round(screen.x); cy = Math.round(screen.y);
    } else {
      const ac = worldMetersToAbsCell(this, wp.worldX, wp.worldY);
      const cc = absCellCenterMeters(this, ac.cellIX, ac.cellIY);
      const feet = this.worldMetersToScreen(cc.x, cc.y);
      const screen = HeadingUp.toOverlayPt(this, feet.x, feet.y);
      cx = Math.round(screen.x); cy = Math.round(screen.y);
    }
    const g = this._workProgressGfx;
    for (const overlay of [g, this._workToolGfx, this._workProgressIcon]) {
      if (overlay) overlay._huUI = true;
    }
    g.clear();
    this._workProgressIcon?.setVisible(false);
    this._workToolGfx?.clear();
    this._strokeWorkRing(g, cx, cy, progress);
    this._drawWorkTool(wp, cx, cy, now);
  }

  _drawWorkTool(wp, cx, cy, now) {
    const icon = this._workProgressIcon;
    if (!icon) return;
    icon.setVisible(false).setRotation(0).setOrigin(0.5).setScale(1).setAlpha(WORK_TOOL_ALPHA);
    const key = this._workProgressToolKey;
    const look = Render.WORK_LOOKS[wp.toolSlot];
    if (!look) {
      if (key && this.textures.exists(key)) icon.setTexture(key, 0).setPosition(cx, cy).setVisible(true);
      return;
    }
    const pose = Render.workToolPose(wp.toolSlot, now - wp.startT);
    if (!pose) return;
    if (key && this.textures.exists(key)) {
      icon.setTexture(key, 0).setVisible(true).setOrigin(pose.gripX, pose.gripY)
        .setScale(pose.scale).setRotation(pose.rotation).setAlpha(pose.alpha)
        .setPosition(cx + pose.x, cy + pose.y);
      if (pose.ripple != null) {
        const g = this._workToolGfx;
        g.lineStyle(1, 0x8ed3e6, 0.5 * (1 - pose.ripple));
        g.beginPath();
        g.arc(cx - 2, cy + 6, 2 + pose.ripple * 4, 0, Math.PI * 2, false);
        g.strokePath();
      }
    } else {
      const age = ((now - wp.startT) % look.beatMs) / look.ms * Render.MELEE_LOOKS.sword.ms;
      const sweep = Render.meleePose({ startT: 0, dir: { x: 1, y: 0 } }, age, 'sword', 12);
      Render.drawMelee(this._workToolGfx, sweep, cx - 10, cy);
    }
  }

  _playWatering(worldX, worldY) {
    const tier = this.save.relics?.watering_can?.tier;
    const ac = worldMetersToAbsCell(this, worldX, worldY);
    const cell = absCellCenterMeters(this, ac.cellIX, ac.cellIY);
    (this._wateringEffects ||= []).push({ ...cell, startT: performance.now(),
      texture: tier ? this._toolTexture('watering_can', tier) : null,
      durationMs: tier ? 800 : Render.MELEE_LOOKS.sword.ms });
  }

  _drawWatering() {
    const now = performance.now();
    this._wateringEffects = (this._wateringEffects || []).filter(effect => {
      const t = (now - effect.startT) / effect.durationMs;
      if (t >= 1) { effect.icon?.destroy(); effect.gfx?.destroy(); return false; }
      const feet = this.worldMetersToScreen(effect.x, effect.y);
      const p = HeadingUp.toOverlayPt(this, feet.x, feet.y);
      const g = effect.gfx ||= this.add.graphics().setDepth(96);
      g._huUI = true;
      g.clear();
      if (!effect.texture) {
        Render.drawMelee(g, Render.meleePose({ startT: effect.startT, dir: { x: 1, y: 0 } },
          now, 'sword', 12), p.x - 10, p.y);
      } else if (this.textures.exists(effect.texture)) {
        const icon = effect.icon ||= this.add.image(0, 0, effect.texture, 0).setDepth(97);
        icon._huUI = true;
        const tilt = Math.sin(Math.PI * Math.min(1, t / 0.85));
        icon.setPosition(p.x + 9, p.y - 9).setOrigin(0.5).setScale(0.9)
          .setRotation(-0.7 * tilt).setAlpha(Math.min(1, (1 - t) / 0.15));
        if (t > 0.15 && t < 0.8) {
          g.fillStyle(0x8ed3e6, 0.8);
          for (let i = 0; i < 3; i++) {
            const drop = ((t - 0.15) * 3 + i / 3) % 1;
            g.fillCircle(p.x + 1 - drop * 3 + i, p.y - 9 + drop * 10, 1);
          }
        }
      }
      return true;
    });
  }

  // Sample a symmetric square neighbourhood around (wcx, wcy) and return the
  // COLOR of the most-common non-road / non-building / non-path cell. Used to
  // tint road cells so the band sits on the surrounding zone.
  //
  // First-hit-in-asymmetric-ring picked DIFFERENT zones for each cell across a
  // wide road, producing visible green/brown stripes where a residential strip
  // ran along one side of the road and grass along the other. Mode of a
  // symmetric radius-3 sample keeps the whole road segment one consistent tint.
  neighborNonRoadColor(wcx, wcy) {
    const t = this.neighborNonRoadType(wcx, wcy);
    return t == null ? null : Render.groundBaseColor(t, COLORS[t] ?? null);
  }

  // The TYPE behind that colour. Polygonal building mode needs the type, not
  // just the colour: a building cell painted as its surrounding zone has to
  // wear that zone's biome TEXTURE too (see the texture pass in render.js), and
  // a colour can't be turned back into a texture key. The sampling — and the
  // memo — live here so both callers see the same answer for a cell.
  streetGroundType(wcx, wcy) {
    // Cave entries may inherit surface metadata; decoration is surface-only.
    if ((this.depth || 0) !== 0) return null;
    const cell = absCellToTile(this, Math.floor(wcx), Math.floor(wcy),
      this._nnScratch || (this._nnScratch = {}));
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
    const ground = entry && !(entry.depth > 0) && entry.streetGround
      && entry.streetGround[cell.iy * cell.n + cell.ix];
    if (ground) return ground - 1;
    // Source landcover is more precise than a neighbourhood majority. Road
    // stamps can cover earlier paths (and vice versa), so ignore saved paving
    // and use the earlier stamp's real ground. Zero is valid grass.
    if (entry && !(entry.depth > 0) && WorldGen.isCobbleTerrain(entry.grid?.[cell.iy * cell.n + cell.ix])) {
      const key = `${cell.ix}_${cell.iy}`;
      for (const under of [entry.roadUnder?.[key], entry.pathUnder?.[key]]) {
        if (under != null && !WorldGen.isCobbleTerrain(under) && !WorldGen.isBuildingTerrain(under)) return under;
      }
    }
    return null;
  }

  neighborNonRoadType(wcx, wcy) {
    // Explicit ground wins even if a fallback was cached before tile loading.
    const themed = this.streetGroundType(wcx, wcy);
    if (themed != null) return themed;
    // Memoise the per-cell result (the TYPE — the colour caller derives its
    // colour from it). Terrain is static after a tile loads, so the mode of a
    // 7×7 sample never changes for a given (wcx, wcy). Without
    // this, every road cell did ~48 `tileCache.get(string-key)` lookups +
    // a Map allocation EVERY FRAME — measurable cause of tap-input lag once
    // a viewport had ≥20 road cells. Cache is unbounded by design but each
    // entry is small and only ever-rendered road cells are populated.
    if (!this._neighborZoneCache) this._neighborZoneCache = new Map();
    // (wcx, wcy) is an ABSOLUTE cell (coords.js encoding; a fraction is
    // floored). Its neighbours are walked by POSITION (absCellOffset), and
    // each resolved to its own tile's grid — a 7×7 sample can straddle a row
    // seam whose cells are a different size.
    const cx0 = Math.floor(wcx), cy0 = Math.floor(wcy);
    // (2^23 per axis: an absolute cell index tops out near 16384 * 350 < 2^23,
    // so the key can't alias two cells the way a ×100000 key could.)
    const key = cx0 * 8388608 + cy0;
    const hit = this._neighborZoneCache.get(key);
    if (hit !== undefined) return hit;
    const R = 3;
    // Reuse a terrain-sized histogram, including bedrock and rocky ground.
    // Derive the domain from the enum so new ground types cannot fall outside it.
    const counts = this._neighborTerrainCounts || (this._neighborTerrainCounts =
      new Int16Array(Math.max(...Object.values(WorldGen.T)) + 1));
    counts.fill(0);
    const scratch = this._nnScratch || (this._nnScratch = {});
    let bestT = -1, bestN = 0;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nc = absCellOffset(this, cx0, cy0, dx, dy);
        const c3 = absCellToTile(this, nc.cellIX, nc.cellIY, scratch);
        const entry = WorldGen.tileCache.get(WorldGen.tileKey(c3.tx, c3.ty));
        if (!entry || !entry.grid) continue;
        const t = entry.grid[c3.iy * c3.n + c3.ix] || 0;
        // Skip roads (any tier), path, and buildings — those are overlays.
        if (t === 7 || t === 8 || t === 13 || t === 14 || t === 9 || t === 11 || t === 12) continue;
        const c = ++counts[t];
        if (c > bestN) { bestN = c; bestT = t; }
      }
    }
    const out = bestT === -1 ? null : bestT;
    // Don't memoise a "no neighbour found" — the surrounding tiles may load
    // moments later and we'd be stuck with a bad result. Only cache once we
    // sampled at least one valid neighbour.
    if (bestN > 0) this._neighborZoneCache.set(key, out);
    return out;
  }

  // === Drawing ===
  // Bodies live in render.js. These thin forwarders preserve the existing
  // call-site shape (this.drawCells, this.drawObjects, this.renderPool,
  // this.worldMetersToScreen, this.screenToWorldMeters) for the update loop,
  // interact.js, and test/tests.js -- behaviour is bit-identical.
  drawCells() {
    const B = window.__boot;
    if (!B) return Render.drawCells(this);
    const t0 = performance.now();
    Render.drawCells(this);
    const dt = performance.now() - t0;
    B.tick('drawCells', dt);
    // Border geometry, the biome-seam wave and the atmosphere resample all
    // gate on borderDirty INSIDE this same pass rather than as separable
    // calls (see the borderDirty comment in render.js), so they can't be
    // ticked apart without splitting the cell-paint loop itself. A second
    // tick under a different label, over the SAME measured span, still
    // answers "how much extra does the crossing frame cost here" —
    // this._boot_crossing was just stamped by the Render.drawCells call above.
    if (this._boot_crossing) B.tick('drawCells @crossing', dt);
  }
  drawRoadGeometry() {
    // Road and building canvases share one heavy rebuild slot per update. The
    // road wrapper opens the slot because _updateTimed always calls it directly
    // before the building wrapper; coords.js lets standalone module tests keep
    // their synchronous draw contract when this sequence is absent.
    this._overlayFrameSeq = (this._overlayFrameSeq || 0) + 1;
    if (typeof RoadOverlay === 'undefined') return;
    RoadOverlay.draw(this);
    // …and then the live pass on top of it: the dwell preview and the shine,
    // re-stroked every frame — both switched off today, so this clears the
    // Graphics and draws nothing (see _drawStreetLive). AFTER draw(), because
    // draw() is what positions the container the live Graphics sits in.
    this._drawStreetLive();
    // …and WHICH lamps a restored street carries, on the surface it just drew.
    // Here rather than in the sweep because this runs on every frame the road
    // is drawn on — including the ones the sweep's gates refuse — and because
    // the list it refreshes has two readers a moment later in drawObjects: the
    // sprite pass that DRAWS each lamp (render.js RENDER_SPEC._streetlamp — a
    // lamp stands on the ground, so it sorts by screen row with every other
    // standing thing) and Lighting.collectLamps, which lights the lit ones.
    this._updateStreetLamps();
  }
  drawBuildingGeometry() { if (typeof BuildingOverlay !== 'undefined') BuildingOverlay.draw(this); }
  drawObjects() {
    const B = window.__boot;
    if (!B) return Render.drawObjects(this);
    const t0 = performance.now();
    Render.drawObjects(this);
    // Lighting.draw runs at the tail of the same pass and times itself
    // (scene._boot_lightMs, ticked as 'lighting'); take it back out so the
    // two rows are the scan and the lightmap, not the scan and scan+map.
    B.tick('drawObjects', performance.now() - t0 - (this._boot_lightMs || 0));
  }
  renderPool(pool, container, list, configure) { Render.renderPool(this, pool, container, list, configure); }
  worldMetersToScreen(wmx, wmy) { return worldMetersToScreen(this, wmx, wmy); }
  screenToWorldMeters(sx, sy) { return screenToWorldMeters(this, sx, sy); }

  // === The PEEK DRAG ======================================================
  // Drag the map to look a little way past the edge of the viewport, let go and
  // it springs back. The character is not a camera mount: the map is a small
  // window and half of "where do I go next" lives just outside it.
  //
  // It is a CAMERA offset (this.peekM, metres, player→camera) and nothing else.
  // playerM never moves, so reach, the tap gates, fog reveal and tile loading
  // all still measure from the body — peeking at a crate three cells away and
  // tapping it correctly says "too far", exactly as it would with the crate on
  // screen at the same distance. Everything that DRAWS goes through
  // coords.js viewAnchorWorldM / viewAnchorCell, which add this offset.
  //
  // The drawn window re-anchors with the camera, so a peek costs nothing: the
  // same 11×11 pass paints a different patch of ground. The cap is what keeps
  // it honest — PEEK_MAX_CELLS stays well inside the loaded 3×3 tile
  // neighbourhood every world pass scans (a tile is hundreds of cells wide).

  // Player's screen position. The camera normally sits on them, so this is the
  // viewport centre; a peek slides them off it by the drag. Everything drawn AT
  // the player rather than at a world position (the sprite and its shadow /
  // halo / arrow / swing) reads its centre from here — never viewCenterX/Y.
  // A looping animation over [start, end] or an explicit frame list — or
  // NONE, when that sheet has no frames to give (it failed to load even after
  // preload's one retry). Phaser builds an animation with an empty frame list
  // happily and then throws the moment anything plays it (getFirstTick reads
  // frames[0].duration), which killed the whole boot on the player's
  // idle-down. A missing key, by contrast, is a no-op in play(): the sprite
  // keeps whatever frame it has. So a sheet that is not there costs its art,
  // never the game.
  _createAnim(key, texKey, start, end, frameRate) {
    const frames = this.textures.exists(texKey)
      ? this.anims.generateFrameNumbers(texKey, Array.isArray(start) ? { frames: start } : { start, end }) : [];
    if (!frames.length) {
      console.warn(`animation ${key}: sheet ${texKey} has no frames — not created`);
      return false;
    }
    this.anims.create({ key, frames, frameRate, repeat: -1 });
    return true;
  }

  playerScreen() {
    const player = this._wreckRepair?.at || playerWorldM(this), anchor = viewAnchorWorldM(this);
    return deltaMToScreen(this, player.x - anchor.x, player.y - anchor.y);
  }

  // How far the BODY's centre sits from the ground point its feet stand on —
  // the one number everything hung on the sprite's centre reads (the sprite
  // itself, the warning halo behind it, the powder countdowns over its head).
  // Standing it is playerFeetNudgeY, which lifts the frame so the visible feet
  // land on the fix; collapsed it is 0, because a body lying down has its
  // midsection where its feet were (see PLAYER_DOWNED_ROTATION).
  playerBodyDy() {
    if (Combat.playerDowned(this.save.energy)) return 0;
    if (this._quicksandPose) return this._quicksandPose.dy;
    return this._playerSubmerged ? 0
      : this.playerFeetNudgeY - Math.max(this._obstacleStep?.liftPx || 0,
        Conditions.flying(this.save) ? CONSUMABLE_SPEC.flight_potion.liftPx : 0);
  }

  // A shot the player looses leaves the BODY's centre as drawn (playerBodyDy,
  // the seat the sprite itself hangs on — so a giant, a dragon, a rider or a
  // flyer fires from their own chest, not from a fixed height off the feet)
  // and settles to the common in-flight lift (SHOT_DRAW_LIFT_PX) over
  // `aimDistM`: the turret arrow's liftFromPx easing in _drawShots.
  loosePlayerShot(shot, aimDistM = shot.rangeM) {
    shot.liftFromPx = -this.playerBodyDy();
    shot.aimDistM = aimDistM;
    (this._shots ||= []).push(shot);
    return shot;
  }

  // …and which way up it is. Same read, so the seat and the turn can never
  // disagree about whether the player is on their feet.
  playerBodyRotation() {
    return Combat.playerDowned(this.save.energy) ? PLAYER_DOWNED_ROTATION : (this._obstacleLean || 0);
  }

  // The waterline follows the body, not the camera. Liquid and quicksand sink
  // the body. Long grass crops the lower half without lowering the body;
  // hedges retain their natural occlusion. Crop in frame coordinates
  // so walking directions and heading-up counterrotation keep the upper half.
  // This is a pose only: movement, reach and world sorting keep the same feet.
  _updatePlayerSubmersion() {
    const airborne = Conditions.flying(this.save) || this.isDragonActive?.();
    let submerged = false, weatherWater = false;
    if (!airborne && !Combat.playerDowned(this.save.energy)
        && !(this._obstacleStep?.liftPx > 0) && this.startWorldM && this.playerM) {
      const feet = playerWorldM(this), cell = this.cellAt(feet.x, feet.y);
      if (cell.loaded) {
        const centre = absCellCenterMeters(this, cell.cellIX, cell.cellIY);
        const at = cellOccupants(this, this.save, centre.x, centre.y);
        const basin = furnitureSpec(this.save.furniture?.[at.furnitureIdx])?.height === 'basin';
        const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
        const tar = entry?.slowCells?.get(cell.iy * entry.cellsPerEdge + cell.ix) === 'tar';
        const fire = this.save.groundFire?.[GroundFire.key(this.depth || 0, cell.cellIX, cell.cellIY)];
        const channel = FloorWallMaterials.isSewerChannel(entry, cell.iy * (entry?.cellsPerEdge || 0) + cell.ix, cell.type);
        weatherWater = basin || channel || cell.type === WorldGen.T.WATER;
        submerged = weatherWater || cell.type === WorldGen.T.TAR_YARD
          || (tar && (!fire || GroundFire.active(fire, Date.now())));
      }
    }
    const sand = this._quicksand;
    const sinking = !airborne && !Combat.playerDowned(this.save.energy)
      && !(this._obstacleStep?.liftPx > 0)
      && sand?.amount > 0 && sand.depth === this.depth && this.startWorldM && this.playerM
      && EnvironmentHazards.quicksandAt(this, this.cellAt(playerWorldM(this).x, playerWorldM(this).y));
    this._quicksandPose = null;
    if (sinking && this.player) {
      const frame = this.player.frame;
      // Four source rows retain the hat tip even in the lowest walking frame.
      const ratio = Math.min(.5, EnvironmentHazards.CONFIG.quicksand.hatPixels / frame.realHeight);
      const height = frame.realHeight * (1 - sand.amount * (1 - ratio));
      const scaledHeight = this.player.displayHeight || frame.realHeight * (this.player.scaleY || 1);
      this._quicksandPose = { height, dy: this.playerFeetNudgeY
        + sand.amount * (scaledHeight * (.5 - ratio) - this.playerFeetNudgeY) };
    }
    this._playerSubmerged = submerged || !!this._quicksandPose;
    const grassCovered = this._obstacleStep?.grassCovered && !airborne
      && !Combat.playerDowned(this.save.energy) && !(this._obstacleStep?.liftPx > 0);
    if (typeof Weather !== 'undefined') Weather.waterContact(this, weatherWater);
    if (!this.player) return;
    if (submerged || this._quicksandPose || grassCovered) {
      const frame = this.player.frame;
      this.player.setCrop(0, 0, frame.realWidth, this._quicksandPose?.height ?? frame.realHeight / 2);
    } else if (this.player.isCropped) this.player.setCrop();
  }

  // Render supplies the same surviving props it draws, including connected
  // wall/hedge frames. Height is spatial: stopping or reversing never runs
  // down a hop timer. Only the balancing lean settles with elapsed time.
  _updateObstacleStep(objects) {
    if (typeof ObstacleStep === 'undefined' || !this.startWorldM || !this.playerM) return;
    const now = performance.now(), { x, y } = playerWorldM(this);
    const prev = this._obstaclePoseAt;
    const dt = prev ? Math.max(0.001, Math.min(0.1, (now - prev.time) / 1000)) : 1 / 30;
    const distance = prev ? Math.hypot(x - prev.x, y - prev.y) : 0;
    this._obstaclePoseAt = { x, y, time: now };
    this._obstacleStep = ObstacleStep.sample(x, y,
      Combat.playerDowned(this.save.energy) ? [] : objects, this.cellM);
    this._updatePlayerSubmersion();
    const moved = distance < this.cellM ? distance : 0; // no lean from teleports
    this._obstaclePhase = (this._obstaclePhase || 0) + moved / this.cellM;
    const motion = Math.min(1, moved / dt / WALK_M_S);
    this._obstacleMotion = (this._obstacleMotion || 0)
      + (motion - (this._obstacleMotion || 0)) * (1 - Math.exp(-dt / 0.12));
    this._obstacleLean = ObstacleStep.balance(this._obstaclePhase,
      this._obstacleMotion * Math.min(1, this._obstacleStep.liftPx / 6));
    const ps = this.playerScreen();
    this.player?.setPosition(ps.x, ps.y + this.playerBodyDy()).setRotation(this.playerBodyRotation());
    // Support is sampled after movement; keep the shadow on those same
    // current ground feet, independent of the body's step or flight lift.
    this.playerShadow?.setPosition(ps.x, ps.y - 1);
    if (this.playerHalo?.visible) this.playerHalo.setPosition(ps.x, ps.y + this.playerBodyDy());
    if (this.weatherAura?.visible) this.weatherAura.setPosition(ps.x, ps.y + this.playerBodyDy());
  }

  // A Phaser pointer's position in LOGICAL px (coords.js gamePt), at this
  // canvas's RENDER_SCALE. The scene method stays because every pointer
  // handler reads it as this._gamePt(p) and peek_drag.test.js drives it there.
  _gamePt(p) {
    return gamePt(p, RENDER_SCALE);
  }

  // Is the camera off the player right now (drag live, or still springing back)?
  isPeeking() {
    return this.peekM.x !== 0 || this.peekM.y !== 0;
  }

  // Set the peek from a drag delta in SCREEN pixels — the finger drags the
  // ground, so the camera moves the other way — clamped to a disc of
  // PEEK_MAX_CELLS so no drag can outrun the loaded world.
  _setPeekFromDrag(dxPx, dyPx) {
    const k = this.cellM / CELL_PX;
    let mx = -dxPx * k, my = -dyPx * k;
    const telescope = carriesItem(this.save, 'field_scope') || Energy.dawnfruitActive(this.save);
    const maxM = PEEK_MAX_CELLS * this.cellM
      / (telescope ? 1 : CARRIED_ITEM_SPEC.field_scope.peekMultiplier);
    const mag = Math.hypot(mx, my);
    if (mag > maxM) { mx = mx / mag * maxM; my = my / mag * maxM; }
    this.peekM.x = mx;
    this.peekM.y = my;
  }

  // Let go and the camera slides home. Eased per frame rather than tweened so
  // it survives a dropped pointerup (see the stuck-touch sweeper) and can be
  // cut short by the next drag without leaving a tween fighting the finger.
  _releasePeek() {
    this._peekDragging = false;
    this._peekPointerId = null;
    this._peekPointer = null;
    if (this.isPeeking()) this._peekReturning = true;
  }

  // Snap the camera back to the player at once, no spring. Used when something
  // OTHER than the drag has moved the view's meaning — a teleport, a descent,
  // a modal taking the screen.
  clearPeek() {
    this._peekDragging = false;
    this._peekPointerId = null;
    this._peekPointer = null;
    this._peekReturning = false;
    this._pinch = null;
    this.mapZoom = this._mapZoomRest || 1;
    this._mapZoomReturning = false;
    this._homeIntro = null;
    if (!this.peekM) return;      // called before the view was set up
    this.peekM.x = 0;
    this.peekM.y = 0;
  }

  // Per-frame spring-back. Exponential ease (frame-rate independent), with a
  // sub-pixel floor so it lands exactly on zero instead of creeping.
  _tickPeek(dt) {
    if (!this._peekReturning) return;
    const k = Math.exp(-dt / (PEEK_RETURN_MS / 1000));
    this.peekM.x *= k;
    this.peekM.y *= k;
    const snapM = 0.5 * (this.cellM / CELL_PX);       // half a screen pixel
    if (Math.abs(this.peekM.x) < snapM && Math.abs(this.peekM.y) < snapM) {
      this.peekM.x = 0;
      this.peekM.y = 0;
      this._peekReturning = false;
    }
  }

  _stepMapZoom(direction) {
    if (this._homeIntro) this.clearPeek();
    const span = VIEW_CELLS / (this._mapZoomRest || MAP_DEFAULT_ZOOM);
    const next = clamp(span - direction * 2, PINCH_VIEW_CELLS, VIEW_CELLS);
    this._pinch = null;
    this._homeIntro = null;
    this._setRestZoom(VIEW_CELLS / next, ZOOM_STEP_MS);
  }
  // THE ONE WRITER of the resting zoom: the +/− step, Home's own zoom. The
  // view EASES to it (the peek's spring, _tickMapZoom, over `tauMs`) instead
  // of cutting; the buttons mark the end stops at once.
  _setRestZoom(zoom, tauMs) {
    this._mapZoomRest = zoom;
    this._mapZoomTauMs = tauMs;
    this._mapZoomReturning = Math.abs((this.mapZoom || 1) - zoom) > 1e-9;
    // A tolerance, not a round: a pinch can rest between the button steps.
    const span = VIEW_CELLS / zoom;
    if (this._zoomInButton) this._zoomInButton.disabled = span <= PINCH_VIEW_CELLS + 1e-6;
    if (this._zoomOutButton) this._zoomOutButton.disabled = span >= VIEW_CELLS - 1e-6;
  }
  // HOME ZOOMS IN ON ITS OWN (owner, Oct 2026): stepping inside the house
  // (scene_venues.js homeInside) eases the view to the closest level — the
  // room fills the frame — and stepping out eases it back to whatever the
  // player had chosen. Once per crossing: a +/− step inside holds until
  // they leave. Surface only; a cellar has no house.
  _tickHomeZoom() {
    const inside = (this.depth || 0) === 0 && typeof this.homeInside === 'function' && !!this.homeInside();
    if (inside && !this._homeZoom) {
      this._homeZoom = { restore: this._mapZoomRest || MAP_DEFAULT_ZOOM };
      this._setRestZoom(PINCH_MAX_ZOOM, HOME_ZOOM_MS);
    } else if (!inside && this._homeZoom) {
      const { restore } = this._homeZoom;
      this._homeZoom = null;
      this._setRestZoom(restore, HOME_ZOOM_MS);
    }
  }

  _buildZoomControl() {
    document.getElementById('map-zoom')?.remove();
    const control = document.createElement('div');
    control.id = 'map-zoom';
    control.setAttribute('role', 'group');
    control.setAttribute('aria-label', 'Map zoom and direction');
    control.style.top = `${this.viewCenterY}px`;
    const button = (label, title, direction) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = label;
      el.setAttribute('aria-label', title);
      el.title = title;
      el.addEventListener('click', e => {
        e.stopPropagation();
        this._stepMapZoom(direction);
      });
      control.appendChild(el);
      return el;
    };
    this._zoomInButton = button('+', 'Zoom in', 1);
    this._zoomOutButton = button('−', 'Zoom out', -1);
    const weather = document.createElement('div');
    weather.className = 'weather-readout';
    weather.setAttribute('role', 'status');
    weather.setAttribute('aria-live', 'polite');
    let lastWeather;
    const syncWeather = this._syncWeatherReadout = () => {
      const W = typeof Weather !== 'undefined' ? Weather : null;
      // Only finite readings render: Number(null) is 0, and an unavailable
      // forecast must hide the readout, not read as a flat zero.
      const temp = W?.currentTemp?.();
      const label = W?.conditionLabel?.() || '', windy = !!W?.windy?.();
      const visible = Number.isFinite(temp) || !!label;
      const parts = visible ? [Number.isFinite(temp) ? `${temp}°` : '', windy ? 'windy' : '', label].filter(Boolean) : [];
      const signature = parts.join(' ');
      if (signature === lastWeather) return;
      lastWeather = signature;
      weather.hidden = !visible;
      if (!visible) return;
      weather.textContent = signature;
      const spoken = [Number.isFinite(temp) ? `${temp} degrees` : '', windy ? 'windy' : '', label].filter(Boolean).join(', ');
      weather.setAttribute('aria-label', spoken);
      weather.title = spoken;
    };
    syncWeather();
    control.appendChild(weather);
    // The resting level may already be an end stop (the default is the closest).
    const span = Math.round(VIEW_CELLS / (this._mapZoomRest || MAP_DEFAULT_ZOOM));
    this._zoomInButton.disabled = span <= PINCH_VIEW_CELLS;
    this._zoomOutButton.disabled = span >= VIEW_CELLS;
    if (HeadingUp.enabled) {
      const lock = document.createElement('button');
      lock.type = 'button';
      lock.className = 'direction-lock';
      let lastLockState;
      const syncLock = this._syncCompassLock = () => {
        const locked = HeadingUp.directionLocked(this);
        const noGps = !HeadingUp.hasGps(this);
        const pending = !!this._compassGpsRequest;
        const state = `${locked}:${noGps}:${pending}`;
        if (state === lastLockState) return;
        lastLockState = state;
        lock.setAttribute('aria-pressed', String(locked));
        lock.setAttribute('aria-label', noGps ? (pending ? 'Detecting GPS — compass locked' : 'Detect GPS to unlock compass direction') : locked ? 'Unlock compass direction' : 'Lock compass direction');
        lock.setAttribute('aria-busy', String(pending));
        lock.title = lock.getAttribute('aria-label');
        const shackle = locked ? 'M8 10V6a4 4 0 0 1 8 0v4' : 'M8 10V6a4 4 0 0 1 7-2.6';
        lock.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="${shackle}"/><path d="M12 14v3"/></svg>`;
      };
      lock.addEventListener('click', e => {
        e.stopPropagation();
        HeadingUp.toggleLock(this);
      });
      syncLock();
      control.appendChild(lock);
    }
    // CSS-pixel chassis controls live outside Phaser's scaled game wrapper.
    document.body.appendChild(control);
    this.events.once('shutdown', () => {
      HeadingUp.cancelGpsRequest(this);
      this._syncCompassLock = null;
      this._syncWeatherReadout = null;
      control.remove();
    });
  }

  // --- Pinch zoom (PINCH_VIEW_CELLS) ---
  // Two map fingers start a pinch, and the zoom follows their spread over the
  // spread they landed at. Neither finger taps when it lifts: the drag owner
  // is marked dragging, and the other finger never owned anything.
  _pinchStart(a, b) {
    const pa = this._gamePt(a), pb = this._gamePt(b);
    this._pinch = { a: a.id, b: b.id, from: this.mapZoom || 1,
      dist: Math.max(1, Math.hypot(pa.x - pb.x, pa.y - pb.y)) };
    this._mapZoomReturning = false;
    if (this._peekPointerId !== null) this._peekDragging = true;
  }

  _pinchMove(a, b) {
    const pa = this._gamePt(a), pb = this._gamePt(b);
    const dist = Math.hypot(pa.x - pb.x, pa.y - pb.y);
    this.mapZoom = clamp(this._pinch.from * dist / this._pinch.dist, 1, PINCH_MAX_ZOOM);
  }

  // A pinching finger lifted: the zoom stays where the fingers left it — it
  // becomes the resting zoom, as a +/− step would (it used to spring back,
  // which made a pinch useless for anything but a glance). A drag owner still
  // on the glass carries on dragging from where it is now, not from where it
  // landed.
  _pinchEnd() {
    this._pinch = null;
    this._setRestZoom(this.mapZoom || 1, PEEK_RETURN_MS);
    const p = this._peekPointer;
    if (p?.isDown && p.id === this._peekPointerId) {
      const at = this._gamePt(p);
      this._peekDownX = at.x;
      this._peekDownY = at.y;
      this._peekFromM = { x: this.peekM.x, y: this.peekM.y };
    }
  }

  // The peek's spring, on the zoom: home within half a screen pixel at the
  // frame's edge, then exactly the selected resting zoom.
  _tickMapZoom(dt) {
    if (!this._mapZoomReturning) return;
    const home = this._mapZoomRest || 1;
    this.mapZoom = home + (this.mapZoom - home) * Math.exp(-dt / ((this._mapZoomTauMs || PEEK_RETURN_MS) / 1000));
    if (Math.abs(this.mapZoom - home) * this.viewSize / 2 < 0.5) {
      this.mapZoom = this._mapZoomRest || 1;
      this._mapZoomReturning = false;
    }
  }

  // --- The opening shot (HomeArea.INTRO) ---
  // A new game opens close on Home: zoomed until INTRO.viewCells span the
  // frame, the camera INTRO.focus off the player, so the wagon fills the
  // top half and the player stands at its door. It waits while a dialog
  // (the opening story, the location prompt) covers the map, holds
  // INTRO.holdMs once the map is clear, then widens
  // back to the normal view over INTRO.outMs. Camera-only, through the same
  // mapZoom and peekM the pinch and the peek use, and it never rests: it ends
  // at the selected resting zoom and no offset. A finger on the map hands
  // the camera to the drag or pinch, which spring home as usual.
  _armHomeIntro() {
    this._homeIntro = { phase: 'wait', t: 0 };
    this._tickHomeIntro(0);
  }
  _tickHomeIntro(dt) {
    const it = this._homeIntro;
    if (!it) return;
    if (this._peekDragging || this._pinch) {
      this._homeIntro = null;
      this._mapZoomReturning = this.mapZoom !== (this._mapZoomRest || 1);
      this._peekReturning = this.isPeeking();
      return;
    }
    const I = HomeArea.INTRO;
    if (it.phase === 'wait') {
      // Placement can wait on GPS, tiles, or a free site. It must not trap
      // the camera in the opening close-up once the player can use the map.
      if ((this.depth || 0) === 0 && !this._dialogOpen()) it.phase = 'hold';
    } else {
      it.t += dt * 1000;
      if (it.phase === 'hold' && it.t >= I.holdMs) { it.phase = 'out'; it.t = 0; }
    }
    // Ease the SPAN of the view, not the zoom factor, so the widening reads
    // as an even pull back rather than a lurch at the start.
    const k = it.phase === 'out' ? Math.min(1, it.t / I.outMs) : 0;
    const e = k * k * (3 - 2 * k);
    const span = I.viewCells + (VIEW_CELLS / (this._mapZoomRest || 1) - I.viewCells) * e;
    this.mapZoom = VIEW_CELLS / span;
    // Keep the opening close-up on the entrance side chosen at placement.
    const a = (this.save.homePlacementHeading || 0) * Math.PI / 180;
    const c = Math.cos(a), s = Math.sin(a);
    this.peekM.x = (I.focus.dx * c - I.focus.dy * s) * this.cellM * (1 - e);
    this.peekM.y = (I.focus.dx * s + I.focus.dy * c) * this.cellM * (1 - e);
    if (k >= 1) {
      this._homeIntro = null;
      this.mapZoom = this._mapZoomRest || 1;
      this.peekM.x = 0;
      this.peekM.y = 0;
    }
  }

  // A logical point on the zoomed map → the point the 1× view draws there,
  // which is the space every tap path, cell hit test and edge dot measures in.
  _unzoomPt(pt) {
    const z = this.mapZoom || 1;
    // A heading-up map turns the picture too (heading_up.js): undo both.
    const r = HeadingUp.toWorldVec(this, (pt.x - this.viewCenterX) / z, (pt.y - this.viewCenterY) / z);
    if (z === 1 && r.x === pt.x - this.viewCenterX && r.y === pt.y - this.viewCenterY) return pt;
    return { x: this.viewCenterX + r.x, y: this.viewCenterY + r.y };
  }

  // Put the zoom on the camera, once per frame. At 1× the camera is
  // applyRenderScale's pure scale over the whole canvas. Zoomed, its viewport
  // shrinks to the map square, so nothing magnified spills past the frame, and
  // zoom and scroll magnify about the viewport centre. The vignette is the
  // frame's chrome, not map: counter-scaled so it stays on the rim.
  _applyMapZoom() {
    const cam = this.cameras?.main;
    if (!cam) return;
    const z = this.mapZoom || 1;
    const rot = HeadingUp.angle(this);
    const chrome = this._mapChrome || [];
    if (z === 1 && !rot) {
      if (!this._mapZoomOn) return;
      this._mapZoomOn = false;
      cam.setViewport(0, 0, W * RENDER_SCALE, H * RENDER_SCALE);
      cam.setRotation(0);
      applyRenderScale(cam);
      for (const g of chrome) g.setPosition(0, 0).setScale(1);
      return;
    }
    this._mapZoomOn = true;
    const rs = RENDER_SCALE, k = rs * z;
    const vx = Math.round(this.viewLeft * rs), vy = Math.round(this.viewTop * rs);
    const vs = Math.round(this.viewSize * rs);
    cam.setViewport(vx, vy, vs, vs);
    cam.setZoom(k);
    cam.setRotation(rot);
    // Device px = viewport + R·k·(logical − scroll), R the heading-up turn
    // (camera origin 0, so it pivots on the viewport corner); solving for the
    // centre keeping rs·centre puts R⁻¹ on the corner-to-centre offset.
    const ax = rs * this.viewCenterX - vx, ay = rs * this.viewCenterY - vy;
    const c = Math.cos(rot), s = Math.sin(rot);
    const sx = this.viewCenterX - (c * ax + s * ay) / k;
    const sy = this.viewCenterY - (-s * ax + c * ay) / k;
    cam.setScroll(sx, sy);
    for (const g of chrome) g.setScale(1 / z).setPosition(sx - vx / k, sy - vy / k);
  }
  // === Interaction ===
  // Dispatch lives in interact.js as a flat TAP_HANDLERS priority array;
  // this method just forwards to it.
  // A PASSENGER TAPS NOTHING (isTooFast): no pickup, no harvest, no chest at a
  // ride's pace — the one gate in front of every world tap.
  handleWorldTap(sx, sy) {
    if (this.isTooFast?.()) { this.flash('Too fast — on foot only.', sx, sy); return; }
    if (this._tapArenaPortal(sx, sy)) return;
    if (this._tapSkyExit(sx, sy)) return;
    interactTap(this, sx, sy);
  }

  // === Coin-burst (a shrine row with reward 'coins' — the reef treasury,
  // the golden shrine's spree along its road) ================================
  // Once per UTC day per POI: the day ledger (Macros.usedToday / markToday —
  // save.coinBurstClaimed[<poiId>YYYYMMDD]); subsequent taps within the same
  // day flash a hint and spawn no coins. Coins themselves are in-memory only
  // (entry.coinDrops); only the ledger persists.
  _coinBurstInteract(sx, sy, poi) {
    const dayKey = utcDayKey();
    const ctx = { scene: this, save: this.save, sx, sy, dirty: false };
    const row = Macros.visitKindForObject(poi);
    if (!row) return;
    const visit = Macros.beginDailyVisit(ctx, poi, { row });
    if (!visit) return;

    // Find walkable cells within ~25m of the POI on the POI's host tile.
    // We restrict to the POI's home tile (cells_per_edge × cells_per_edge)
    // — the burst radius is ~5 cells at 5m/cell which fits inside one tile
    // for almost every POI placement, and saves us a multi-tile scan.
    const tileEdgeM = this.tileEdgeM;
    // The POI's tile and its cell on that tile's own grid (coords.js — the
    // same conversion every tap gate uses, never floor(metres / cellM)).
    const { tx, ty, ix: poiLocalCX, iy: poiLocalCY } = worldMetersToTileCell(this, poi.x, poi.y);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    if (!entry || !entry.grid) {
      // Tile evicted between render and tap — shouldn't happen since the
      // chest sprite is in view, but bail rather than crash.
      this.flash('...', sx, sy);
      visit.finish();
      return;
    }
    // The host tile's OWN grid (its row's N) and its cell size in the frame.
    const N = entry.cellsPerEdge || rowCells(this, ty);
    const cellM = tileEdgeM / N;
    const RADIUS_CELLS = Math.max(2, Math.ceil(25 / cellM));   // ~5 cells at 5m
    const MAX_BURST_CELLS = RADIUS_CELLS * 3;                  // ~75 m, the escalated reach
    // Scatter only on legitimate spawn cells: walkable, off-road, and not deep
    // in a private yard. WorldGen.isSpawnCell is the single source of truth,
    // shared with the X-mark scatter above. This burst is centred on a POI, so
    // pass it as a public anchor — residential cells right around the chest are
    // fair game even if no road is within frontage.
    //
    // The road mask is only HALF of "don't spawn here" (CLAUDE.md's spawn
    // rule): the other half is opts.occupied, the Set of cells a tree, rock or
    // wildplant already claimed at rasterize time. spawnInTile builds that Set
    // ONCE per tile and stashes it on entry._spawnOpts.occupied precisely so
    // later passes (traps' per-frame tick, and now this burst) can reuse it
    // instead of re-scanning entry.objects/wildplants — the cave coin pass in
    // spawnCaveCreatures already guards this exact case ("a coin under a rock
    // sprite reads as a rock"). A burst can in principle fire on a tile whose
    // spawn pass hasn't run yet (the chest sprite is drawn from `entry.objects`
    // alone, which exists before `_spawned`), so fall back to no occupancy
    // check rather than crash on a missing entry._spawnOpts.
    const occupiedIdx = (entry._spawnOpts && entry._spawnOpts.occupied) || null;
    const burstOpts = { roadMask: entry.roadMask, quiet: entry.quietMask, spawnWhy: entry.spawnWhy, gameplayTiers: entry.gameplayTiers,
      roadClass: entry.roadClass, occupied: occupiedIdx, pois: [{ ix: poiLocalCX, iy: poiLocalCY }] };
    // Cells within `r` that will take a coin: the shared spawn rule (the pot
    // itself is the public anchor, so the cells right round it pass the
    // frontage test) and the player's side of any major road. No relaxed
    // pass: a burst in a tight spot is a smaller burst, never a coin in the
    // street or in somebody's garden.
    const gather = (r) => {
      const out = [];
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const cx = poiLocalCX + dx, cy = poiLocalCY + dy;
          if (cx < 0 || cy < 0 || cx >= N || cy >= N) continue;
          // Skip the POI's own cell (chest sprite sits there).
          if (dx === 0 && dy === 0) continue;
          if (!WorldGen.isSpawnCell(entry.grid, N, N, cx, cy, burstOpts, 'attractor')) continue;
          if (WorldGen.privateVetoAt(tx, ty, cx, cy)) continue;
          if (!sameSideAs(this, tx * tileEdgeM + (cx + 0.5) * cellM, ty * tileEdgeM + (cy + 0.5) * cellM)) continue;
          out.push({ cx, cy });
        }
      }
      return out;
    };
    // KEEP LOOKING UNTIL THERE IS A BURST TO SCATTER: widen the ring (the same
    // rule) out to MAX_BURST_CELLS.
    let candidates;
    if (row.fillScreen && row.path) {
      // THE GOLDEN SHRINE: a coin on every free seat of its road's verges on
      // this tile (poi.coinSeats — street_variants.js lays them), never off
      // them; the seats already passed the spawn gate when the road was
      // dressed, so here only what stands on them now (an object, a live
      // coin, a zone's ground, this player's private-ground veto) turns one away.
      candidates = [];
      const x0 = tx * tileEdgeM, y0 = ty * tileEdgeM;
      const occupied = new Set(entry._spawnOpts?.occupied || []);
      const zoneCoverage = entry.zone && (entry.zone.coverage || entry.zone.idx);
      const pathAuthored = StreetVariants.VARIANT_BY_ID[poi._shrineStreet]?.size === 'path';
      for (const coin of entry.coinDrops || []) if (coin.expiresAt > Date.now())
        occupied.add(Math.floor((coin.y - y0) / cellM) * N + Math.floor((coin.x - x0) / cellM));
      for (const seat of poi.coinSeats || []) {
        const cx = Math.floor((seat.x - x0) / cellM), cy = Math.floor((seat.y - y0) / cellM);
        if (cx < 0 || cy < 0 || cx >= N || cy >= N || (cx === poiLocalCX && cy === poiLocalCY)) continue;
        if (occupied.has(cy * N + cx) || (!pathAuthored && zoneCoverage?.[cy * N + cx]) || WorldGen.privateVetoAt(tx, ty, cx, cy)) continue;
        candidates.push({ cx, cy, tx, ty, entry, x: seat.x, y: seat.y });
      }
    } else if (row.fillScreen) {
      // The reef fills the visible ground across tile seams. Each tile keeps
      // its own grid, occupancy and access rules; unopened tiles add nothing.
      candidates = [];
      const anchor = viewAnchorWorldM(this), half = VIEW_CELLS / 2 * cellM;
      const center = worldMetersToTileCell(this, anchor.x, anchor.y);
      eachTile3x3(center.tx, center.ty, (coinTX, coinTY) => {
        const coinEntry = WorldGen.tileCache.get(WorldGen.tileKey(coinTX, coinTY));
        if (!coinEntry?.grid) return;
        const coinN = coinEntry.cellsPerEdge || rowCells(this, coinTY), unit = tileEdgeM / coinN;
        const x0 = coinTX * tileEdgeM, y0 = coinTY * tileEdgeM;
        const occupied = new Set(coinEntry._spawnOpts?.occupied || []);
        for (const coin of coinEntry.coinDrops || []) if (coin.expiresAt > Date.now())
          occupied.add(Math.floor((coin.y - y0) / unit) * coinN + Math.floor((coin.x - x0) / unit));
        const opts = { roadMask: coinEntry.roadMask, quiet: coinEntry.quietMask,
          spawnWhy: coinEntry.spawnWhy, gameplayTiers: coinEntry.gameplayTiers, roadClass: coinEntry.roadClass, occupied,
          pois: coinTX === tx && coinTY === ty ? [{ ix: poiLocalCX, iy: poiLocalCY }] : undefined };
        const minX = Math.max(0, Math.ceil((anchor.x - half - x0) / unit - .5));
        const maxX = Math.min(coinN - 1, Math.floor((anchor.x + half - x0) / unit - .5));
        const minY = Math.max(0, Math.ceil((anchor.y - half - y0) / unit - .5));
        const maxY = Math.min(coinN - 1, Math.floor((anchor.y + half - y0) / unit - .5));
        for (let cy = minY; cy <= maxY; cy++) for (let cx = minX; cx <= maxX; cx++) {
          if (coinTX === tx && coinTY === ty && cx === poiLocalCX && cy === poiLocalCY) continue;
          if (!WorldGen.isSpawnCell(coinEntry.grid, coinN, coinN, cx, cy, opts, 'attractor')) continue;
          if (WorldGen.privateVetoAt(coinTX, coinTY, cx, cy)) continue;
          const x = x0 + (cx + .5) * unit, y = y0 + (cy + .5) * unit;
          if (!sameSideAs(this, x, y)) continue;
          candidates.push({ cx, cy, tx: coinTX, ty: coinTY, entry: coinEntry, x, y });
        }
      });
    } else candidates = gather(RADIUS_CELLS);
    // The burst: its size off the pot's density on its tile (potCoinsFor),
    // a few of them (a quarter at most) at the player's feet, the rest
    // scattered round the pot.
    const burstN = row.fillScreen ? candidates.length : potCoinsFor(poi.poiDensity);
    const nearN = row.fillScreen ? 0 : Math.min(COIN_BURST_NEAR_PLAYER, Math.floor(burstN / 4));
    const scatterN = burstN - nearN;
    for (let r = RADIUS_CELLS + 2; candidates.length < scatterN && r <= MAX_BURST_CELLS; r += 2) {
      candidates = gather(r);
    }
    // Constrain to the visible SCREEN AREA — coins may sit right at its edge,
    // never past it. The widen/relax escalation above can reach out to
    // MAX_BURST_CELLS (3x the spec'd ~25m) when a suburb has too few
    // legitimate spawn cells nearby, and a coin placed out there is invisible
    // for its whole 60s life: the player tapped something ON SCREEN, so
    // "Scattered N coins!" has to mean coins they can actually walk over to.
    // viewAnchorWorldM is the camera anchor every screen projection in
    // render.js measures from (coords.js) — the same point a coin's sx/sy is
    // computed against — so filtering against it (not the POI) is what
    // actually matches what's on screen.
    const anchor = viewAnchorWorldM(this);
    const screenHalfM = (VIEW_CELLS / 2) * cellM;
    if (!row.fillScreen) candidates = candidates.filter(({ cx, cy }) => {
      const wx = tx * tileEdgeM + (cx + 0.5) * cellM;
      const wy = ty * tileEdgeM + (cy + 0.5) * cellM;
      return Math.abs(wx - anchor.x) <= screenHalfM && Math.abs(wy - anchor.y) <= screenHalfM;
    });
    // Sort the (now on-screen) candidates nearest-to-the-POI-first so the
    // burst still reads as clustered on the chest the player just tapped,
    // rather than an even spread across the whole visible screen.
    candidates.sort((a, b) => {
      if (row.fillScreen) return 0;
      const da = (a.cx - poiLocalCX) ** 2 + (a.cy - poiLocalCY) ** 2;
      const db = (b.cx - poiLocalCX) ** 2 + (b.cy - poiLocalCY) ** 2;
      return da - db;
    });
    const n = Math.min(scatterN, candidates.length);
    // Shuffle only the near buffer we're actually drawing coins from, so the
    // exact cells still vary run to run without reaching past it for cells
    // near the far edge of the search box.
    const pool = shuffleInPlace(candidates.slice(0, Math.max(n, scatterN * 2)));
    // Where each coin lands: { entry, x, y } — the pot's scatter on the pot's
    // tile, then the rest of the burst at the player's feet (nearN, plus
    // whatever the scatter could not seat).
    const drops = [];
    const taken = new Set();
    for (let i = 0; i < n; i++) {
      const cell = pool[i], { cx, cy } = cell;
      const x = cell.x ?? tx * tileEdgeM + (cx + 0.5) * cellM;
      const y = cell.y ?? ty * tileEdgeM + (cy + 0.5) * cellM;
      taken.add(`${cell.tx ?? tx}_${cell.ty ?? ty}_${cx}_${cy}`);
      drops.push({ entry: cell.entry || entry, x, y });
    }
    if (!row.fillScreen) for (const d of this._coinCellsNearPlayer(burstN - n, COIN_BURST_NEAR_R, taken)) drops.push(d);
    // NOTHING SEATED, NOTHING SPENT. The day's claim is written only once a
    // coin will actually land: "No room to scatter!" used to fire AFTER the
    // coin will actually land: a pot in a tight spot (or tapped with the view
    // peeked away) must not eat the day's burst and pay nothing.
    if (drops.length === 0) {
      this.flash('No room to scatter!', sx, sy);
      visit.finish();
      return;
    }
    // The ledger's one writer (it prunes takes older than a week).
    visit.claim();
    if (typeof persistSave === 'function') persistSave(this.save);
    const expiresAt = Date.now() + COIN_BURST_LIFE_MS;
    drops.forEach((d, i) => {
      d.entry.coinDrops = d.entry.coinDrops || [];
      d.entry.coinDrops.push({ kind: 'coindrop', x: d.x, y: d.y, id: `coin_${poi.id}_${dayKey}_${i}`, expiresAt });
    });
    this.flashLoot(`Scattered ${drops.length} coins!`, UI_GOLD, 1, null, this.coinIconEl());
    visit.present();
  }

  // Up to `count` coin cells around the PLAYER's feet (never the feet cell
  // itself), within `r` cells, nearest ring first: the shared spawn rule (off
  // the road band, under nothing, no private yard) on the player's side of any
  // major road — the pot scatter's rule. On the tile
  // the player stands on, in that tile's own grid. `taken` holds cells
  // already used ("tx_ty_cx_cy"). Returns [{ entry, x, y }].
  _coinCellsNearPlayer(count, r, taken) {
    const out = [];
    if (count <= 0) return out;
    const tileEdgeM = this.tileEdgeM;
    const { x: wx, y: wy } = playerWorldM(this);
    const { tx, ty, ix: pcx, iy: pcy } = worldMetersToTileCell(this, wx, wy);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    if (!entry || !entry.grid) return out;
    const N = entry.cellsPerEdge || rowCells(this, ty);
    const cellM = tileEdgeM / N;
    const opts = { roadMask: entry.roadMask, quiet: entry.quietMask, spawnWhy: entry.spawnWhy, gameplayTiers: entry.gameplayTiers,
      occupied: (entry._spawnOpts && entry._spawnOpts.occupied) || null };
    for (let ring = 1; ring <= r && out.length < count; ring++) {
      const cells = [];
      WorldGen.ringCells(pcx, pcy, ring, ring, (cx, cy) => {
        if (cx < 0 || cy < 0 || cx >= N || cy >= N) return;
        if (!WorldGen.isSpawnCell(entry.grid, N, N, cx, cy, opts, 'minor')) return;
        if (WorldGen.privateVetoAt(tx, ty, cx, cy)) return;
        if (!sameSideAs(this, tx * tileEdgeM + (cx + 0.5) * cellM, ty * tileEdgeM + (cy + 0.5) * cellM)) return;
        if (taken.has(`${tx}_${ty}_${cx}_${cy}`)) return;
        cells.push({ cx, cy });
      });
      shuffleInPlace(cells);
      for (const { cx, cy } of cells) {
        if (out.length >= count) break;
        taken.add(`${tx}_${ty}_${cx}_${cy}`);
        out.push({ entry, x: tx * tileEdgeM + (cx + 0.5) * cellM, y: ty * tileEdgeM + (cy + 0.5) * cellM });
      }
    }
    return out;
  }

  // --- Movement collision & level transitions ---
  // True if the cell at world point (wmx,wmy) is a solid cave wall. Unloaded
  // cells return false so the player is never trapped at a tile seam mid-load.
  //
  // Surface bedrock is the only terrain movement collision. WorldGen.isWalkable answers a
  // different question up here — "may a person legally stand on this cell",
  // which excludes every road tier and water, and is what gates loot/spawn
  // placement. The player has always been free to walk over roads and rivers
  // (they're really out there doing it), so feeding that predicate to the
  // follow step would wall the body in behind the nearest street.
  // A cast that hooks a slime (interact.js fishing): seat it beside the
  // player's FEET, angry. See fishedSlimeSpawn.
  spawnFishedSlime() {
    const { x: px, y: py } = playerWorldM(this);
    return fishedSlimeSpawn(this, performance.now(), px, py, this.playerToWorldCell());
  }
  _cellBlocked(wmx, wmy) {
    if (typeof PushBlocks !== 'undefined' && PushBlocks.at(this, wmx, wmy)) return true;
    if (this.depth === Arena.DEPTH) return !this._arenaCanWalk(wmx, wmy);
    const c = this.cellAt(wmx, wmy);
    if (this.depth === 0) return c.loaded && c.type === WorldGen.T.EXCLUSION_ROCK;
    if (!c.loaded) return false;
    // Water is waded through on every floor; spawn safety still excludes it.
    return c.type !== WorldGen.T.WATER && !WorldGen.isWalkable(c.type);
  }
  // Mine a blocking cave wall into walkable floor. Mutates the live tile grid
  // (so collision + rendering update at once) and records the dug cell so the
  // passage is re-opened whenever this tile is regenerated (_applyDugWalls).
  digCaveWall(tx, ty, ix, iy, cellIX, cellIY) {
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    if (entry && entry.grid) entry.grid[iy * entry.cellsPerEdge + ix] = 24;   // CAVE_FLOOR
    this.dugWallSet.add(`${this.depth}:${cellKeyFromAbsCell(cellIX, cellIY)}`);
  }
  // Re-apply previously-dug walls to a freshly (re)generated cave tile's grid.
  // Cave tiles are derived from the surface on demand, so a dug-out cell would
  // otherwise come back as solid rock after the tile is evicted and reloaded.
  _applyDugWalls(entry, tx, ty) {
    if (!entry || !entry.grid || !this.dugWallSet.size) return;
    const N = entry.cellsPerEdge;
    const prefix = `${entry.depth}:`;
    const scratch = {};
    for (const k of this.dugWallSet) {
      if (!k.startsWith(prefix)) continue;
      const coord = k.slice(prefix.length);          // "absIX_absIY"
      const us = coord.indexOf('_');
      const aix = parseInt(coord.slice(0, us), 10);
      const aiy = parseInt(coord.slice(us + 1), 10);
      // Absolute → this tile's own cell (coords.js; the rows' grids differ).
      const t = absCellToTile(this, aix, aiy, scratch);
      if (t.tx !== tx || t.ty !== ty) continue;
      const ix = t.ix, iy = t.iy;
      if (ix < 0 || iy < 0 || ix >= N || iy >= N) continue;
      const idx = iy * N + ix;
      if (entry.grid[idx] === 25) entry.grid[idx] = 24;   // CAVE_WALL → CAVE_FLOOR
    }
  }
  // === Target-follow movement (every depth) ===
  // ONE movement model, surface and cave alike: nothing drives the body
  // directly. A TARGET point moves — the GPS fix up top, the player's steering
  // input either way — and the body walks toward it. Underground the target
  // floats free through rock and the body mines what blocks it; on the surface
  // _cellBlocked is always false, so the same code degrades to a plain walk and
  // the mining branches can never fire.
  //
  // Steer the target by an input velocity (the keyboard). The target
  // ignores walls entirely — it's just a point the body heads toward. Any steer
  // clears the auto-mine pause so pursuit resumes.
  _steerTarget(vx, vy, speedMul, dt) {
    if (!this._targetM) this._targetM = { x: this.playerM.x, y: this.playerM.y };
    if (!vx && !vy) return;
    const n = Math.hypot(vx, vy);
    this._targetM.x += (vx / n) * WALK_M_S * speedMul * dt;
    this._targetM.y += (vy / n) * WALK_M_S * speedMul * dt;
    this._followPaused = false;
    if (this.compassDeg == null) this.facing = { x: vx, y: vy };
  }
  // Snap the walk target onto the body and drop any pause. Call after ANY warp
  // that moves playerM without the body having walked there — teleport presets,
  // taking a staircase, a dragon landing. Also drops the stick's manual offset:
  // after a warp there's no "how far I walked off the GPS" left to honour, and
  // keeping it would just walk the player straight back off the new spot.
  // Without this the stale target survives the warp and the body walks back.
  syncMoveTarget() {
    // A peek is a look at the ground AROUND YOU; after a warp that ground is
    // somewhere else, so the camera snaps back onto the body rather than
    // spring-easing across a view that has nothing to do with the old one.
    this.clearPeek();
    this._targetM = { x: this.playerM.x, y: this.playerM.y };
    this._manualOffsetM = { x: 0, y: 0 };
    this._steerDistAccrue = 0;
    this._steerCostAccrue = 0;
    this._followPaused = false;
    this._detourHold = null;   // a side of a wall back where the body was
  }
  // Place the body ON the GPS fix — the "too far to walk" answer shared by a
  // jumped fix (the GPS watcher) and the walk home (_driftHome), so the two
  // sides can't drift apart on what a placement does. The caller owns the
  // target and the stick offset (the fix path zeroes the offset and re-targets
  // the fix; the drift calls syncMoveTarget). Underground the placement also
  // carves the landing cell: a snap into solid rock would leave the character
  // standing inside a wall, which was the reason both snaps were surface-only
  // until Sep 2026 — and why the walk home never ran in a cave at all.
  _placeBodyOnFix() {
    if (Conditions.active(this.save, 'confused') || this._confusedRecover) return;
    this.playerM.x = this.gpsM.x;
    this.playerM.y = this.gpsM.y;
    this._carveLanding();
  }
  // THE CUT — wraps a "place the body outright" moment (see _placeBodyOnFix)
  // in the transition described at TELEPORT_FADE_OUT_MS above: a burst where
  // the player is currently standing, fade to black, `place()` runs hidden
  // behind the black (so it can do whatever a caller needs — placement,
  // re-targeting — in whatever order that caller already does it), then fade
  // back in on wherever `place` left the body. `_teleporting` guards re-entry:
  // both call sites re-check their own gap every frame, and the gap is still
  // "too far" for the whole 2 s the cut takes — re-entry is a no-op (the cut
  // already under way owns the eventual placement), never a second fade
  // stacked on the first.
  // Falls back to running `place` immediately when there's no camera to fade
  // (headless tests, a stub scene) — the cut is a courtesy, not a dependency.
  _teleportCut(place) {
    const cam = this.cameras?.main;
    if (!cam || typeof cam.fadeOut !== 'function') { place(); return; }
    if (this._teleporting) return;
    this._teleporting = true;
    const cut = this._teleportCutToken = {};
    const clear = () => {
      if (this._teleportCutToken !== cut) return;
      this._teleporting = false;
      this._teleportCutToken = null;
    };
    const p = this.playerScreen();
    this._burstAt('shiny', p.x, p.y);
    cameraBlackout(this, place, {
      outMs: TELEPORT_FADE_OUT_MS, inMs: TELEPORT_FADE_IN_MS,
      onDone: clear,
    });
    this.time?.delayedCall?.(TELEPORT_FADE_OUT_MS + TELEPORT_FADE_IN_MS + 500, clear);
  }
  // Dig out the cave-wall cell under the player's feet, if that is what they
  // are standing in. Called after a placement underground, and again from the
  // tile loader for each cave tile that arrives, because the tile under a
  // placed body is very often NOT loaded yet (that is what "too far" means) —
  // its cell reads as open until the grid lands, and lands as rock. Recorded
  // through digCaveWall like any other dig, so the pocket survives a rebuild.
  // No-op on the surface, on an unloaded cell, and on anything but a wall.
  _carveLanding(onlyTile = null) {
    if (!(this.depth > 0)) return;
    const feet = playerWorldM(this);
    const c = this.cellAt(feet.x, feet.y + this.feetOffsetM);
    if (onlyTile && (c.tx !== onlyTile.tx || c.ty !== onlyTile.ty)) return;
    if (!c.loaded || c.type !== 25 /* CAVE_WALL */) return;
    this.digCaveWall(c.tx, c.ty, c.ix, c.iy, c.cellIX, c.cellIY);
  }
  // How far the character is standing from the player's REAL position, in
  // metres. That gap is what stick walking buys and what the map's warnings are
  // about: cheap steering close to home, a darkening character further out, and
  // the walk back when you let go. Measured body-to-fix when there's a fix; with
  // no GPS at all the accumulated stick offset is the only notion of "away".
  // Is the player's REAL position (the GPS fix) near Home — the shared
  // near-home test (HomeArea.isNear, NEAR_M) about the live Home? True with
  // no fix to ask, so a desktop or sandbox session keeps the body's answer.
  _gpsNearHome() {
    if (!this.gpsM || !this.startWorldM) return true;
    const home = this.homeWorldPos?.();
    if (!home) return false;
    return HomeArea.isNear(this.startWorldM.x + this.gpsM.x, this.startWorldM.y + this.gpsM.y, HomeArea.NEAR_M, home);
  }
  _gpsAwayM() {
    if (this.gpsM) {
      return Math.hypot(this.playerM.x - this.gpsM.x, this.playerM.y - this.gpsM.y);
    }
    const o = this._manualOffsetM;
    return Math.hypot(o.x, o.y);
  }
  // Has the player been walked OFF their real position by hand? A GPS fix to
  // be away from, and either the stick's banked offset past
  // Combat.OFF_GPS_MIN_CELLS or the keyboard's session-long manual override.
  // With no fix at all there is nothing to be away from, so no penalty. The
  // offset drains back as the body walks home (_driftHome), so the penalty
  // lifts on its own once you let go and it arrives.
  _offGps() {
    if (!this.gpsM) return false;
    if (this._gpsManualOverride) return true;
    const o = this._manualOffsetM;
    return !!o && Math.hypot(o.x, o.y) > Combat.OFF_GPS_MIN_CELLS * this.cellM;
  }
  // The multiplier on the player's OWN attacks (melee wheel, bow, staff):
  // Dragon Powder doubles them, being off the GPS takes a third off
  // (Combat.OFF_GPS_ATTACK_MUL) unless the player rides a horse (isRiding —
  // a mounted rider fights at full strength anywhere). One answer both
  // attack paths read.
  _attackMul() {
    return (this.isDragonActive() ? CONSUMABLE_SPEC.dragon_powder.damageMul : 1)
      * (this._offGps() && !isRiding(this.save) ? Combat.OFF_GPS_ATTACK_MUL : 1);
  }
  // The FLAT damage a hit of the player's own carries on top, after
  // _attackMul — its own attack type's training ('melee' a blow, 'ranged' an
  // arrow, 'magic' a bolt; Combat.trainingBonus). One answer every attack
  // path reads, by type. Giant adds its flat bonus to melee blows.
  _attackFlat(kind) {
    const training = Combat.TRAINING_KINDS[kind]?.unit === 'dmg' ? Combat.trainingBonus(this.save, kind) : 0;
    const giant = kind === 'melee' ? PotionEffects.meleeBonus(this.save) : 0;
    return training + giant;
  }
  // Is the stick actually being PUSHED right now? Pointer-down alone isn't
  // enough — a finger resting on a centred nub holds _movePadHeld true while
  // steering nothing, and treating that as steering would animate the player
  // walking on the spot.
  _stickPushed() {
    const v = this.joystickVec;
    return !!(this._movePadHeld && v && (v.x || v.y));
  }
  // Boots set walking speed and cost. Dragon and Speed lend tiers to both;
  // coffee adds speed tiers only; a bike rack multiplies speed (boots.boost).
  _walkRelics() {
    let speedTier = this.save.armor?.boots?.tier || 0;
    let costTier = speedTier;
    let buffTier = this.isDragonActive() ? DRAGON_WALK_COST_TIER : 0;
    if ((this.save.speedPotionUntil ?? 0) > Date.now()) {
      buffTier = Math.max(buffTier, SPEED_POTION_WALK_COST_TIER);
    }
    speedTier = Math.max(speedTier, buffTier);
    costTier = Math.max(costTier, buffTier);
    if ((this.save.coffeeUntil ?? 0) > Date.now()) {
      speedTier = Math.min(SPEED_POTION_WALK_COST_TIER, speedTier + COFFEE_BOOT_BOOST);
    }
    // A BIKE RACK's loan (items.js BIKE_RACK_SPEED_MUL for BIKE_RACK_MS —
    // interactables.js writes save.bikeUntil): a factor on the speed, not a
    // tier, carried on the boots to steerSpeedMul like every other reason.
    // A ridden HORSE (items.js HORSE_RIDE, isRiding) is the same kind of
    // factor; a horse and a rack do not stack, the faster one counts. Only the
    // horse charges for it: its energyMul rides the boots' costTier to
    // steerEnergyCost.
    // A WHEELBARROW shrine's push (Shrines.BARROW_SPEED_MUL, boon `barrow`)
    // joins them on the same terms.
    const bike = (this.save.bikeUntil ?? 0) > Date.now() ? BIKE_RACK_SPEED_MUL : 1;
    const barrow = Shrines.leverActive(this.save, 'barrow') ? Shrines.BARROW_SPEED_MUL : 1;
    const riding = isRiding(this.save);
    const boost = Math.max(bike, barrow, riding ? HORSE_RIDE.speedMul : 1);
    const costMul = riding ? HORSE_RIDE.energyMul : 1;
    return { boots: { tier: speedTier, costTier, boost, costMul } };
  }
  // Steer with the STICK — the one control that walks you somewhere other than
  // where the GPS says you are. Unlike _steerTarget (the keyboard, which is
  // a free debug takeover) this is a first-class part of play:
  //
  //   • it moves the target AND banks the same delta into _manualOffsetM, so
  //     the next fix targets gpsM + offset and the ground you covered by hand
  //     isn't undone a second later;
  //   • it costs STAMINA, per cell, because this is the character covering
  //     ground you didn't. Walking with the GPS stays free — that's you
  //     actually walking.
  //
  // Boots scale stick speed and energy cost per cell. Dragon Powder and Speed
  // lend tier 8 / 9 to both for their duration.
  _steerManual(vx, vy, dt) {
    // Steering by hand is the opposite of walking home — clear the flag the
    // hint draws from, or it would stay lit from the last drift frame.
    this._driftingHome = false;
    const n = Math.hypot(vx, vy);
    if (!n) return;
    // The "no GPS — use the stick or WASD" line is a lesson, not a status.
    // The player just demonstrated they know it, so updateHUD stops drawing
    // it from here on. Session-scoped: a fresh load offers the hint again,
    // which costs one line until the first step and needs no save migration.
    this._steeredManually = true;
    // Out of energy is a hard stop, not a slow crawl: the stick simply can't
    // walk you any further off the GPS until you rest. Throttle the nag so it
    // doesn't fire every frame the player keeps pushing.
    if ((this.save.energy ?? 0) <= 0) {
      const now = Date.now();
      if (now - (this._steerTiredFlashAt || 0) > 3000) {
        this._steerTiredFlashAt = now;
        this.flashAtPlayer(TOO_TIRED_MSG);
      }
      return;
    }
    const relics = this._walkRelics();
    const step = WALK_M_S * steerSpeedMul(relics) * Conditions.movementMul(this.save) * dt;
    const dx = (vx / n) * step, dy = (vy / n) * step;
    if (!this._targetM) this._targetM = { x: this.playerM.x, y: this.playerM.y };
    // TAKE THE WHEEL AT ONCE. The stick nudges the TARGET, and _followStep
    // walks the body toward it — which is right while steering, because the
    // body then sits within one step of a target being dragged along. But if
    // the stick is taken MID AUTO-WALK the target is tens of metres ahead in
    // the old direction, so a frame's nudge barely bends the course and the
    // character keeps marching the way it was going for a second or two before
    // the accumulated offset wins. It reads as momentum, and nobody asked for
    // momentum. Re-anchoring on takeover makes the first push move the body.
    //
    // The OFFSET moves with the target. The target is gpsM + offset, so
    // pulling the target back onto the body without the offset leaves the
    // abandoned lead in the offset — a walk home that had bled the offset
    // ahead of the body, or a GPS chase that hadn't caught up. The next fix
    // then re-targets gpsM + offset, a point the body is NOT at, and the auto
    // walk carries on the moment the stick is let go, under a countdown that
    // promised it wouldn't. Shifting the offset by the same delta keeps
    // target == gpsM + offset == body, so the only way home again is
    // _driftHome, after its debounce.
    // The half-cell test only ever fires on takeover — while steering, the gap
    // is one step, far inside it.
    if (Math.hypot(this._targetM.x - this.playerM.x, this._targetM.y - this.playerM.y)
        > this.cellM * 0.5) {
      this._manualOffsetM.x += this.playerM.x - this._targetM.x;
      this._manualOffsetM.y += this.playerM.y - this._targetM.y;
      this._targetM.x = this.playerM.x;
      this._targetM.y = this.playerM.y;
    }
    this._targetM.x += dx;
    this._targetM.y += dy;
    this._manualOffsetM.x += dx;
    this._manualOffsetM.y += dy;
    this._followPaused = false;
    // Remember which way the stick is pushing. _followStep animates from this
    // rather than from its own step vector while you steer: the body sits
    // within a step of a target you're dragging along, so its step vector
    // wobbles (and briefly points backwards) frame to frame, which showed up
    // as the sprite flickering between walk and idle and flipping direction.
    this._stickHeading = { x: vx / n, y: vy / n };
    this._lastStickT = Date.now();   // the walk-home timer starts when you stop
    if (this.compassDeg == null) this.facing = { x: vx, y: vy };
    // Per-cell stamina, banked fractionally and spent in STEER_DRAIN_LUMP-sized
    // bites, so a 0.15/cell Frost boots debits a lump every ~13 cells rather than
    // rounding up to a pip per cell. The rate is the same either way — the lump
    // only decides how coarse the steps are. Close to
    // your real position it's a fifth of that: pottering around the block you're
    // actually standing on shouldn't cost what striking out across town does,
    // and the discount is what makes the stick usable for lining up a tap.
    this._steerDistAccrue += Math.hypot(dx, dy);
    const near = this._gpsAwayM() <= NEAR_GPS_CELLS * this.cellM;
    const costPerCell = steerEnergyCost(relics) * (near ? NEAR_GPS_COST_MUL : 1);
    while (this._steerDistAccrue >= this.cellM) {
      this._steerDistAccrue -= this.cellM;
      this._steerCostAccrue += costPerCell;
      while (this._steerCostAccrue >= STEER_DRAIN_LUMP) {
        this._steerCostAccrue -= STEER_DRAIN_LUMP;
        const before = this.save.energy ?? 0;
        Energy.set(this.save, before - STEER_DRAIN_LUMP);
        // CLAUDE.md: "when you add an energy gain or loss the player can see,
        // pop it with _popEnergy and name the cell." Every continuous drain
        // rolls up (_bankDrain) and flushes as ONE throttled pop rather than
        // one per pip — a long drag across town would otherwise spam a "-1⚡"
        // every single cell. Flushed in update() (_flushDrainPops), not here,
        // because _steerManual only runs while the stick is actually pushed.
        // A cost to the BODY (walking, not a tap on a cell): no ix/iy, so it
        // lands on the player's own cell like the slime leech.
        this._bankDrain('walk', -(before - this.save.energy));
        this._warnIfTiring(before);
        if (this.updateEnergyDOM) this.updateEnergyDOM();
      }
    }
  }
  // Interacting with the world puts the walk-home countdown back to its full
  // WALK_HOME_IDLE_MS (a no-op before the stick has ever been let go).
  _resetWalkHome() {
    if (this._lastStickT) this._lastStickT = Date.now();
  }
  // Is the walk home ON HOLD? A work wheel (standing still to chop a tree is
  // being busy, not idle — an AUTO wheel, auto-mining, isn't) or any dialog on
  // screen (body.modal-open, the same live signal the pads hide on). Held is a
  // PAUSE of the debounce, not a block: see _driftHome.
  _walkHomeHeld() {
    return this._busyWheel() || this._dialogOpen();
  }
  // Let go of the stick and, after a few seconds, the character walks itself
  // back to where you actually are. Stick walking builds up an offset from the
  // GPS (see _steerManual); this bleeds that offset back toward zero, dragging
  // the walk target home with it so _followStep walks the body there at its
  // own pace. Free — you're returning to reality, not spending a trip.
  //
  // At every depth (underground the body mines its way home, and a far return
  // is placed with the landing carved — see below), only while a fix is
  // actually driving (a keyboard takeover owns the target outright), and never
  // mid-wheel: standing still to chop a tree fifty metres out is being busy,
  // not being idle.
  _driftHome(dt) {
    // Every early return below is a frame where the character is NOT walking
    // itself home, so the flag the hint reads is cleared up front and set only
    // once the offset is actually being bled off.
    this._driftingHome = false;
    if (!this.gpsM || this._gpsManualOverride) return;
    if (this._stickPushed()) return;
    // A work wheel RESETS the debounce: working is interacting, so the full
    // WALK_HOME_IDLE_MS starts again when the wheel ends (a map tap does the
    // same, _resetWalkHome). A dialog PAUSES it instead: the clock slides
    // forward with the frame, so the countdown resumes where it stood (and a
    // mid-return picks up its ramp where it was) — never a dialog ending with
    // the walk already overdue.
    if (this._walkHomeHeld()) {
      if (this._lastStickT) {
        this._lastStickT = this._busyWheel()
          ? Date.now()
          : Math.min(Date.now(), this._lastStickT + dt * 1000);
      }
      return;
    }
    if (Date.now() - (this._lastStickT || 0) < WALK_HOME_IDLE_MS) return;
    // TOO FAR TO WALK — place the body instead. Past GPS_SNAP_M the gap is the
    // same thing a jumped fix treats as travel the player never made on foot,
    // and the rule has to be the same whichever side opened it: a fix that
    // jumps 500 m re-anchors you instantly, so a 500 m gap the stick opened
    // cannot be a minutes-long trudge back across terrain you aren't on any
    // more. The body chases at DEBUG_SPEED_MUL x walk pace (14 m/s) at best,
    // so half a kilometre is the better part of a minute of watching a
    // character walk in a straight line with the stick unusable under it.
    // Measured body-to-fix (_gpsAwayM), not by the stick offset: the offset
    // can bleed to zero with the body still hundreds of metres behind it, and
    // that lag is the same walk from the player's side of the screen.
    //
    // Still behind the idle debounce above, and deliberately: the distance
    // decides how the return is MADE, never when it starts. Yanking someone
    // mid-push would be the 500 ms hair-trigger bug with a warp on the end.
    //
    // Underground too. Until Sep 2026 this whole method was surface-only, so
    // a stick walk down a cave left the character parked that far off the
    // GPS for good: every later fix re-targeted fix + offset and nothing ever
    // bled the offset away ("underground I am not auto-walking to GPS"). The
    // one real reason to stay off the caves was this snap dropping the body
    // inside rock, and _placeBodyOnFix carves the landing cell instead.
    if (this._gpsAwayM() > GPS_SNAP_M && !this._confusedRecover
        && !Conditions.active(this.save, 'confused')) {
      this._teleportCut(() => {
        this._placeBodyOnFix();
        this.syncMoveTarget();    // drops the offset, the target and the ghost
      });
      return;
    }
    const off = this._manualOffsetM;
    const mag = Math.hypot(off.x, off.y);
    if (mag < 0.01) return;
    this._driftingHome = true;
    // Ease the return in (see WALK_HOME_RAMP_MS): squared ramp from the moment
    // the idle timer expires, so an interrupted nudge gives up almost no ground
    // while a real stop still gets home at walking pace.
    const rampT = Math.min(1, (Date.now() - (this._lastStickT || 0) - WALK_HOME_IDLE_MS)
                              / WALK_HOME_RAMP_MS);
    const ease = rampT * rampT;
    const step = Math.min(mag, WALK_M_S * WALK_HOME_SPEED_MUL
                                 * steerSpeedMul(this._walkRelics()) * ease * dt);
    if (step <= 0) return;
    const dx = -(off.x / mag) * step, dy = -(off.y / mag) * step;
    off.x += dx; off.y += dy;
    if (!this._targetM) this._targetM = { x: this.playerM.x, y: this.playerM.y };
    this._targetM.x += dx;
    this._targetM.y += dy;
    this._followPaused = false;
  }
  // Seconds left on the walk-home debounce, for the stick's countdown — or
  // null when there is nothing to count down to. The gates are _driftHome's
  // own: it only counts while a return is actually pending (a fix driving,
  // the stick let go, no wheel, and an offset to bleed — at any depth), so the
  // number on the stick is always a promise the walk will keep. Whole
  // seconds, rounded UP: "5" the instant you let go, "1" for the last second,
  // gone when the walk starts. Pure — no DOM — so the test suite drives it.
  _walkHomeCountdownS() {
    if (!this.gpsM || this._gpsManualOverride) return null;
    if (this._walkHomeHeld() || this._stickPushed()) return null;
    const off = this._manualOffsetM;
    if (!off || Math.hypot(off.x, off.y) < 0.01) return null;
    const left = WALK_HOME_IDLE_MS - (Date.now() - (this._lastStickT || 0));
    if (left <= 0) return null;
    return Math.ceil(left / 1000);
  }
  // Write the countdown onto the stick. The label lives on the pad itself (see
  // buildMovePad) so the number sits under the thumb that just let go — the
  // one place the player is looking when they wonder whether the character is
  // about to walk off. Only touches the DOM when the number changes.
  _updateWalkHomeCountdown() {
    const el = this._movePadCountdownEl;
    if (!el || !el.isConnected) return;
    const s = this._walkHomeCountdownS();
    // _walkHomeCountdownS stays a NUMBER (the tests drive it directly); the
    // unit is put on here, at the one place that writes the DOM, so the cap
    // reads "5s" like every other countdown in the game rather than a bare 5.
    const text = s == null ? '' : shortDuration(s * 1000);
    if (text === this._movePadCountdownText) return;
    this._movePadCountdownText = text;
    el.textContent = text;
    el.classList.toggle('on', !!text);
  }
  // The walk home is the one bit of movement the player didn't ask for frame by
  // frame — the character just starts walking, and until now the only clue was
  // the GPS dot quietly getting closer. So while it runs, draw a lead: a thin
  // dashed line from the feet to the dot with the dashes marching that way,
  // running all the way into the crosshair. It says "on my way back there" in
  // the one place the player is already looking, and it costs nothing to
  // ignore. No arrowhead: the line lands ON the marker, and the marker is
  // already the thing being pointed at — a chevron a few px short of it just
  // pointed at a target it was covering.
  //
  // Deliberately quiet. It waits out WALK_HOME_HINT_IDLE_MS after the stick was
  // last touched (the walk itself starts earlier, at WALK_HOME_IDLE_MS — the
  // first moments need no explaining to the player who just let go),
  // and it draws nothing until the feet are clear of the ring, so a jittering
  // fix under a standing body never grows a stub of a line. Gold and
  // translucent — the same gold the GPS ring itself is drawn in (UI_GOLD,
  // 0xffe066), so the line and the marker it runs to read as one piece of
  // furniture rather than two unrelated marks, and it stays quieter than the
  // coloured compasses (the green tutorial dot, the cyan pairy dot) by being
  // translucent.
  _drawWalkHomeHint(dt) {
    const g = this.walkHomeGfx;
    if (!g) return;
    g.clear();
    if (!this._driftingHome || !this.gpsGhost?.visible) return;
    if (Date.now() - (this._lastStickT || 0) < WALK_HOME_HINT_IDLE_MS) return;
    // Both endpoints are ground points: the character's feet are the player's
    // own screen point (feet-on-the-fix) and the GPS marker sits on the fix.
    const ps = this.playerScreen();
    const x0 = ps.x, y0 = ps.y;
    const x1 = this.gpsGhost.x;
    const y1 = this.gpsGhost.y;
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    // Stop short of the character at the near end so the line never runs into
    // the sprite. At the far end it stops on the GPS RING itself rather than
    // short of it: the line is meant to reach the marker, so it touches it.
    // The ring is the 'gps_ring' bake laid flat (GPS_RING.tilt), so its
    // radius along the line is the ellipse's at that bearing.
    const NEAR_GAP = 11;
    if (len < 1e-6) return;
    const ux = dx / len, uy = dy / len;
    const rx = this.gpsGhost.displayWidth * GPS_RING.r / GROUND_MARK.bakePx;
    const ry = rx * GPS_RING.tilt;
    const FAR_GAP = 1 / Math.hypot(ux / rx, uy / ry);
    if (len < NEAR_GAP + FAR_GAP + 10) return;
    const from = NEAR_GAP, to = len - FAR_GAP;
    const DASH = 5, PERIOD = 11, MARCH = 26;   // px, px, px/s
    if (!this._reducedMotion) {
      this._walkHomeDashPhase = (this._walkHomeDashPhase + MARCH * dt) % PERIOD;
    }
    // Collected first, stroked twice: a soft dark pass under the gold one, so
    // the line holds up over pale ground (roads, sand) as well as grass — the
    // same keyline trick the stick's rim and the crosshair itself use.
    const segs = [];
    // One period of lead-in so the dash entering at the near end is drawn
    // clipped rather than popping into existence at full length.
    for (let s = from - PERIOD + this._walkHomeDashPhase; s < to; s += PERIOD) {
      const a = Math.max(s, from), b = Math.min(s + DASH, to);
      if (b > a) segs.push([x0 + ux * a, y0 + uy * a, x0 + ux * b, y0 + uy * b]);
    }
    const stroke = (list, width, colour, alpha) => {
      g.lineStyle(width, colour, alpha);
      for (const [ax, ay, bx, by] of list) {
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.strokePath();
      }
    };
    stroke(segs, 3.5, 0x0a1420, 0.22);
    stroke(segs, 2, 0xffe066, 0.55);
  }
  // Two states the player needs to feel without reading a number, both painted
  // on the character itself: an EMPTY TANK (nothing works until you rest) and
  // being FAR from where you actually are (the walk home is long and every step
  // out there is at full price). Each tints the sprite and lights a pulsing
  // halo behind it — red for empty, near-black for far — so the warning reads
  // at a glance in the corner of the eye. Empty wins when both are true: it's
  // the one that stops you doing anything.
  //
  // The far-tint is graded, not a switch: the character dims steadily from the
  // edge of the near ring out to DARK_FULL_CELLS, so the drift outward is
  // visible while it's happening rather than snapping at a threshold.
  _updatePlayerAura() {
    const DARK_FULL_CELLS = 10;     // fully dimmed by here
    const DIM_FLOOR = 0.45;         // darkest the character gets
    const away = this._gpsAwayM();
    const nearM = NEAR_GPS_CELLS * this.cellM;
    const spent = (this.save.energy ?? 0) <= 0;
    const far = away > nearM;
    // A hit just landed (_flashPlayerHit): a flick of red that wins over both
    // states for HIT_FLASH_MS, then hands back to whichever of them holds.
    const nowMs = performance.now();
    const hitLeft = (this._hitFlashUntilT || 0) - nowMs;
    const hit = hitLeft > 0;
    // A STATUS JUST LANDED (_flashPlayerStatus): a flick in the row's own
    // colour, under the hit (a blow still reads first) and over every state.
    const flicked = (this._statusFlashUntilT || 0) > nowMs;
    // A STATUS on the body wears its row's tint (Conditions.DEFINITIONS —
    // the same colour a foe wears, render.js): a burn flickers against the
    // farmer's own colour, a poison holds. Under the hit flick and the empty
    // bar, over the far-from-GPS dim.
    // The first active row, in table order, whose tint shows this instant.
    const status = Object.keys(Conditions.DEFINITIONS)
      .find((id) => Conditions.active(this.save, id) && Conditions.conditionTintOn(id, nowMs));
    // Pulse: a slow breath, faster and deeper for the empty-tank warning.
    const t = nowMs / 1000;
    const periodS = spent ? 1.2 : 2.0;
    const wave = 0.5 + 0.5 * Math.sin((t / periodS) * Math.PI * 2);
    if (hit || flicked || spent || far || status) {
      let tint = 0xffffff;
      if (hit) {
        tint = HIT_FLASH_TINT;
      } else if (flicked) {
        tint = this._statusFlashTint;
      } else if (spent) {
        tint = 0xff6b6b;
      } else if (status) {
        tint = Conditions.DEFINITIONS[status].tint;
      } else {
        const k = Math.min(1, (away - nearM) / Math.max(1, (DARK_FULL_CELLS - NEAR_GPS_CELLS) * this.cellM));
        const v = Math.round(255 * (1 - (1 - DIM_FLOOR) * k));
        tint = (v << 16) | (v << 8) | v;
      }
      this.player.setTint(mulTint(tint, (this._dragonActive || this._playerArt?.robeColor != null) ? null : this.save.playerColor));
      const key = (hit || spent) ? 'halo_red' : 'halo_dark';
      if (this.playerHalo.texture.key !== key) this.playerHalo.setTexture(key);
      // Strength follows the same k as the tint for the far case, so a halo
      // never shouts before the character has visibly dimmed.
      const strength = spent ? 1 : Math.min(1, (away - nearM) / (nearM * 2));
      // The hit is the halo at its brightest, decaying over the flash — this
      // is the channel that shows on a renderer where the tint does not.
      const size  = hit ? 46 : 38 + 6 * wave;
      const alpha = hit ? 0.2 + 0.6 * (hitLeft / HIT_FLASH_MS)
                        : (0.25 + 0.35 * wave) * strength;
      const ps = this.playerScreen();
      // On the BODY's centre, through the one accessor — the empty-tank red is
      // the halo that shows while the player is down, so a halo left on the
      // standing nudge would hang a body-length above the collapsed sprite it
      // is warning about.
      this.playerHalo
        .setDisplaySize(size, size)
        .setAlpha(alpha)
        .setPosition(ps.x, ps.y + this.playerBodyDy())
        .setVisible(true);
    } else {
      // At rest the farmer wears the save's own colour — the same tint other
      // players see on them (multiplayer.js), so you can spot yourself.
      this.player.setTint((!this._dragonActive && this._playerArt?.robeColor == null && this.save.playerColor) || 0xffffff);
      if (this.playerHalo.visible) this.playerHalo.setVisible(false);
    }
    // A faint temperature halo is a second, lower aura channel: warnings above
    // may still use playerHalo, while Weather.EFFECTS owns this colour and beat.
    const weatherAura = typeof Weather !== 'undefined' ? Weather.auraEffect(this) : null;
    if (this.weatherAura && weatherAura) {
      const ps = this.playerScreen();
      const pulse = 0.5 + 0.5 * Math.sin((nowMs % weatherAura.auraPeriodMs) / weatherAura.auraPeriodMs * Math.PI * 2);
      const key = `halo_weather_${weatherAura.band}`;
      if (this.weatherAura.texture.key !== key) this.weatherAura.setTexture(key);
      const size = weatherAura.auraSize + weatherAura.auraPulsePx * pulse;
      this.weatherAura.setDisplaySize(size, size).setAlpha(weatherAura.auraAlpha)
        .setPosition(ps.x, ps.y + this.playerBodyDy()).setVisible(true);
    } else if (this.weatherAura?.visible) this.weatherAura.setVisible(false);
    // THE GHOST. While nothing can perceive the player — a Shadow Powder's
    // minute, or collapsed on an empty bar — the body fades, and its contact
    // shadow fades with it. It is the same isUnnoticed() every hostile branch
    // in wanderCreatures asks, so the picture cannot promise a stealth the AI
    // isn't honouring: fade and safety begin and end on one expression.
    //
    // Alpha, not tint, on purpose. The two states this covers already own the
    // tint channel (the empty tank's red, the far-from-GPS dim) and the halo
    // beside it, and both of those are WARNINGS the player still needs while
    // down — a ghost that couldn't also go red would cost more than it says.
    // Fading is the one channel nothing else is using, and it says the right
    // thing by itself: less there.
    const ghost = this.isUnnoticed() ? UNNOTICED_ALPHA : 1;
    this.player.setAlpha(ghost);
    this.playerShadow?.setAlpha(
      (this._dragonActive ? PLAYER_SHADOW_ALPHA_FLYING : PLAYER_SHADOW_ALPHA) * ghost);
  }
  // Move the body one frame toward the target through open cells, mining a wall
  // only when it actually blocks the path AND can't be walked around (a cave
  // case only — the surface has no blocked cells).
  // "Choice of 2 cells": try the X-step and the Y-step of the heading
  // independently so the body slides past a wall that's off to the side. Then
  // DETECT BEING BLOCKED BY PROGRESS, not geometry: if heading toward the target
  // barely closed the gap this frame, a wall is in the way (a flat wall the old
  // wedge-only check would slide against forever). When blocked, first try a
  // single-cell jog around it (_detourDir) and only dig if no such trivial
  // detour exists. _startAutoMine no-ops unless a wall is really ahead, so a
  // body merely outrun by fast steering on open floor won't dig.
  // Remaining confusion trades walking intent for the spinning compass. Both
  // share walking pace, so distant GPS targets cannot overpower the effect.
  _confusedStep(dt, capMS, intent = null) {
    if (!(dt > 0) || Combat.playerDowned(this.save.energy)) return;
    const wheel = this._busyWheel?.();   // a catch does not root you (_followStep)
    if (wheel && !wheel.flee) { this._playDirected(this.player, 'idle'); return; }
    // The compass heading a facing angle reads as: atan2(fx, -fy) of (cos a, sin a).
    const shownDeg = (a) => (Math.atan2(Math.cos(a), -Math.sin(a)) * 180 / Math.PI + 360) % 360;
    if (!this._confusedLoop) {
      // NO JUMP AT ONSET (owner, Oct 2026): the spin starts from the TRUE
      // direction — the way the body faces, else the device heading, else
      // the way to the follow target — and the shown compass starts at its
      // real reading, each drifting from there at turnRadS. A random start
      // swung the body and the heading-up map round in a single frame.
      const f = this.facing, deg = this.compassDeg;
      const toward = !this._followPaused && this._targetM
        ? { x: this._targetM.x - this.playerM.x, y: this._targetM.y - this.playerM.y } : null;
      const angle = f && (f.x || f.y) ? Math.atan2(f.y, f.x)
        : Number.isFinite(deg) ? Math.atan2(-Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180))
        : toward && (toward.x || toward.y) ? Math.atan2(toward.y, toward.x) : 0;
      this._confusedLoop = {
        angle,
        turn: (Math.random() < 0.5 ? -1 : 1) * Conditions.DEFINITIONS.confused.turnRadS,
        // The real reading's lead over the facing's own heading, kept for the
        // whole spin so the compass drifts from where it truly pointed.
        compassOffset: Number.isFinite(deg) ? ((deg - shownDeg(angle)) % 360 + 540) % 360 - 180 : 0,
        compassBefore: { deg: this.compassDeg ?? null, facing: { ...this.facing }, mapRot: this.mapRot },
      };
    }
    const loop = this._confusedLoop;
    const takeover = Conditions.confusionSteering(this.save);
    const manual = intent && (intent.x || intent.y);
    // Input and collisions affect translation only; the compass turns steadily.
    const balanceMul = typeof ObstacleStep !== 'undefined' ? ObstacleStep.speedMul(this._obstacleStep) : 1;
    const speed = Math.min(WALK_M_S, capMS > 0 ? capMS : Infinity) * balanceMul * Conditions.movementMul(this.save);
    let remaining = dt;
    while (remaining > 0) {
      const step = Math.min(remaining, 0.05);
      remaining -= step;
      loop.angle += loop.turn * step;
      let ux = 0, uy = 0;
      if (takeover < 1) {
        const target = manual ? intent : !this._followPaused && this._targetM;
        if (target) {
          const tx = manual ? target.x : target.x - this.playerM.x;
          const ty = manual ? target.y : target.y - this.playerM.y;
          const distance = Math.hypot(tx, ty);
          if (distance > (manual ? 0 : this.cellM * 0.15)) {
            const strength = manual ? 1 : Math.min(1, distance / (speed * step || 1));
            ux = tx / distance * strength; uy = ty / distance * strength;
          }
        }
      }
      const dx = (ux * (1 - takeover) + Math.cos(loop.angle) * takeover) * speed * step;
      const dy = (uy * (1 - takeover) + Math.sin(loop.angle) * takeover) * speed * step;
      const x = this.playerM.x + dx, y = this.playerM.y + dy;
      if (typeof WallSmash !== 'undefined' && WallSmash.hold(this, x, y)) continue;
      if (!this._cellBlocked(this.startWorldM.x + x, this.startWorldM.y + y + (this.feetOffsetM || 0))) {
        this.playerM.x = x; this.playerM.y = y;
      }
    }
    this.facing = { x: Math.cos(loop.angle), y: Math.sin(loop.angle) };
    this.compassDeg = ((shownDeg(loop.angle) + (loop.compassOffset || 0)) % 360 + 360) % 360;
    this._playDirected(this.player, 'walk', this.facing.x, this.facing.y);
  }

  // Recovery's clock starts when the condition ends (CONFUSED_RECOVER_MS),
  // whether or not the body ever took a confused step.
  _expireConfusedRecover(now) {
    if (!this._confusedRecover || Conditions.active(this.save, 'confused')) { this._confusedRecoverUntil = null; return; }
    this._confusedRecoverUntil ??= now + CONFUSED_RECOVER_MS;
    if (now >= this._confusedRecoverUntil) { this._confusedRecover = false; this._confusedRecoverUntil = null; }
  }
  _endConfusedWalk() {
    // Sensor samples continue smoothing privately during confusion. Restore
    // their latest heading, or the pre-effect fallback on devices without one.
    const compass = this._deviceCompass || this._confusedLoop?.compassBefore;
    this.compassDeg = compass?.deg ?? null;
    if (compass?.facing) this.facing = { ...compass.facing };
    // Without a sensor heading, heading-up otherwise keeps the last spun angle.
    if (this.compassDeg == null && compass?.mapRot != null) {
      this.mapRot = compass.mapRot;
      this._huTurning = false;
    }
    this._confusedLoop = null;
    this._confusedRecover = true;
  }

  _followStep(dt, capMS) {
    // No target yet (surface before the first fix / any steer) — stand still.
    if (!this._targetM) { this._playDirected(this.player, 'idle'); return; }
    // A wheel is running (auto-mine, or a manual chop/mine the player tapped):
    // hold position until it resolves so the body doesn't wander off its work.
    // An AUTO-engaged sword fight is exempt — you didn't ask for it, so it must
    // not root you to the spot (see _busyWheel). So is a CATCH (`flee`): its
    // creature bolts for the edge of your reach, and you may walk after it.
    const wheel = this._busyWheel();
    if (wheel && !wheel.flee) { this._playDirected(this.player, 'idle'); return; }
    // Paused after a tap-interrupt — wait for the next steer (GPS/keyboard).
    if (this._followPaused) { this._playDirected(this.player, 'idle'); return; }
    // Steering? Then the walk animation follows the STICK, not the step vector
    // (see _stickHeading) — and "arrived" doesn't mean stop, because the target
    // is being dragged away again the very next frame.
    const steering = this._stickPushed() && this._stickHeading;
    const body = this.playerM;
    const dx = this._targetM.x - body.x, dy = this._targetM.y - body.y;
    const dist = Math.hypot(dx, dy);
    // The deadband only gates STARTING a walk, so GPS jitter under a standing
    // body doesn't set it shuffling. Once walking, the body finishes on the
    // exact target (`move` is clamped to `dist`): stopping at the deadband
    // left it trailing a moving target — the walk home, a stream of fixes — by
    // that much, and parked it short of the middle of the GPS ring.
    const deadband = this.cellM * 0.15;
    if (dist < 1e-3) this._followSettled = true;
    else if (dist > deadband) this._followSettled = false;
    if (this._followSettled) {   // arrived — sit still, don't jitter
      this._confusedRecover = false;
      if (steering) this._playDirected(this.player, 'walk', this._stickHeading.x, this._stickHeading.y);
      else this._playDirected(this.player, 'idle');
      return;
    }
    // Catch-up speed: walk pace, scaled up with distance so the body keeps up
    // with fast (debug/GPS-jump) steering without ever teleporting, capped so a
    // big jump still reads as travel rather than a warp. One extra × per
    // FOLLOW_RAMP_M of gap — see that constant for why the rate is what it is.
    // `move` is clamped to `dist` besides, so no ramp can overshoot the target.
    //
    // While the STICK is held, floor it at the player's own stick speed: you
    // can never outrun your own legs. Without this the body settles
    // (steerSpeedMul - 1) cells behind a stick that's being held down — at
    // Frost that's a 20 m tail, and 20 m of coasting after you let go, which
    // reads as lag rather than speed. The floor is deliberately NOT applied
    // when the stick is idle: boots would otherwise have the body darting
    // after every few metres of GPS jitter. The cap has to clear the floor —
    // stick speeds run past DEBUG_SPEED_MUL from tier 4 up, and a cap under
    // the floor would silently cancel it.
    const stickMul = this._stickPushed() ? steerSpeedMul(this._walkRelics()) : 1;
    const mul = Math.min(Math.max(DEBUG_SPEED_MUL, stickMul),
                         Math.max(stickMul, 1 + dist / FOLLOW_RAMP_M));
    // SLOW (_bodyHold): tar or stakes underfoot cap the body's pace.
    if (this._confusedRecover) capMS = Math.min(capMS ?? Infinity, WALK_M_S);
    const balanceMul = typeof ObstacleStep !== 'undefined' ? ObstacleStep.speedMul(this._obstacleStep) : 1;
    const moveSpeed = Math.min(WALK_M_S * mul, capMS > 0 ? capMS : Infinity) * balanceMul * Conditions.movementMul(this.save);
    const move = Math.min(moveSpeed * dt, dist);
    const ux = dx / dist, uy = dy / dist;
    const foot = this.feetOffsetM;
    const open = (nx, ny) =>
      !this._cellBlocked(this.startWorldM.x + nx, this.startWorldM.y + ny + foot);
    const beforeX = body.x, beforeY = body.y;
    const nx = body.x + ux * move, ny = body.y + uy * move;
    if (typeof WallSmash !== 'undefined' && WallSmash.hold(this, nx, ny)) {
      this._playDirected(this.player, 'idle');
      return;
    }
    if ((ux !== 0) && open(nx, body.y)) body.x = nx;
    if ((uy !== 0) && open(body.x, ny)) body.y = ny;
    // Heading is the facing FALLBACK only — a real compass reading wins, same
    // rule _steerTarget follows. (The walk animation always uses the heading:
    // _playDirected is handed the vector explicitly rather than reading
    // this.facing.)
    if (this.compassDeg == null) this.facing = { x: ux, y: uy };
    if (steering) this._playDirected(this.player, 'walk', this._stickHeading.x, this._stickHeading.y);
    else this._playDirected(this.player, 'walk', ux, uy);
    // How much closer did we actually get? Against a wall in the heading
    // direction this collapses toward zero even while sliding sideways, so
    // we're blocked when progress is under half the step we tried to take.
    const moved = dist - Math.hypot(this._targetM.x - body.x, this._targetM.y - body.y);
    if (moved < move * 0.5 && dist <= deadband) {
      // Blocked on the last few centimetres (a fix just inside a wall): close
      // enough — settle rather than jog or dig for them.
      this._followSettled = true;
    } else if (moved < move * 0.5) {
      // Blocked. Don't dig if a single-cell jog gets us around the obstacle —
      // mining is reserved for walls the player can't trivially walk past.
      const detour = this._detourDir(ux, uy);
      if (detour) {
        const sx = body.x + detour.x * move, sy = body.y + detour.y * move;
        if (detour.x !== 0 && open(sx, body.y)) body.x = sx;
        if (detour.y !== 0 && open(body.x, sy)) body.y = sy;
        if (this.compassDeg == null) this.facing = { x: detour.x, y: detour.y };
        this._playDirected(this.player, 'walk', detour.x, detour.y);
      } else {
        this._startAutoMine(ux, uy);
      }
    }
    if (this.save && typeof CompassModules !== 'undefined') CompassModules.recordWalk(this, Math.hypot(body.x - beforeX, body.y - beforeY));
    // Arrival can consume only part of a long frame. Contact hazards charge
    // that walking time, not the idle remainder after reaching the target.
    return move / moveSpeed;
  }
  // Is the wall blocking forward progress one the body can trivially walk
  // around — one cell out of its way? Returns a unit perpendicular vector to
  // jog toward (the open side), or null if rounding the obstacle would take
  // more than a single-cell detour (in which case mining is the only way
  // through). "Trivial" means: the cell one step to the side is open AND the
  // cell forward of that sidestep is open, so a single jog clears a 1-cell-wide
  // wall. A thicker wall fails the forward check and falls through to mining.
  // The side it picks is COMMITTED (_detourHold, DETOUR_COMMIT_MS): the same
  // heading axis asks the same side first until the hold lapses, so the jog
  // can't flip the choice it was made by.
  _detourDir(ux, uy) {
    const m = this.cellM;
    const feet = playerWorldM(this), bx = feet.x, by = feet.y + this.feetOffsetM;
    const open = (cdx, cdy) => !this._cellBlocked(bx + cdx * m, by + cdy * m);
    return committedDetourDir(this, ux, uy, open, performance.now(), DETOUR_COMMIT_MS);
  }
  // Pick the wall cell blocking progress toward the target (dominant axis first)
  // and start an auto-mine wheel on it. No-op if no adjacent wall is found.
  _startAutoMine(ux, uy) {
    const feet = playerWorldM(this), bx = feet.x, by = feet.y + this.feetOffsetM;
    // Two candidates: the X-neighbour and Y-neighbour toward the target, in
    // dominant-axis order so we cut the most useful wall first.
    const cand = Math.abs(ux) >= Math.abs(uy)
      ? [[Math.sign(ux), 0], [0, Math.sign(uy)]]
      : [[0, Math.sign(uy)], [Math.sign(ux), 0]];
    for (const [cdx, cdy] of cand) {
      if (!cdx && !cdy) continue;
      const c = this.cellAt(bx + cdx * this.cellM, by + cdy * this.cellM);
      if (c.loaded && c.type === 25 /* CAVE_WALL */) { this._beginAutoMine(c); return; }
    }
  }
  // Start a work-wheel that digs cave-wall cell `c` (from cellAt) into floor and
  // drops stone — the same payout/cost as tapping a wall by hand. Auto-pauses on
  // empty energy so the player isn't silently stuck against a wall.
  _beginAutoMine(c) {
    const { cellIX, cellIY } = c;
    const { x: wx, y: wy } = absCellCenterMeters(this, cellIX, cellIY);
    const cost = (typeof effectivePickCost === 'function') ? effectivePickCost(this.save.relics) : 0;
    // Affordability GATE only — do NOT deduct here. Unlike a hand-tapped mine
    // (which the player starts deliberately and waits out), the body kicks off
    // these wheels on its own — up to 9s bare-handed — while the player is
    // tapping to steer underground. An up-front charge with
    // refund-on-bail (abortWorkProgress) meant every tap during the wheel handed
    // the energy back, so a whole tunnel could be dug for almost nothing.
    // Charge at COMPLETION instead (in the wheel callback below): a dug wall
    // always costs, an interrupted one costs nothing — and isn't dug.
    const payableCost = typeof Weather !== 'undefined' ? Weather.workCost(this, cost) : cost;
    if (payableCost > (this.save.energy ?? 0)) {
      this.flashAtPlayer(TOO_TIRED_MSG);
      this._followPaused = true;   // out of energy — stop chewing the wall
      return;
    }
    const durMs = (typeof toolDurationMs === 'function')
      ? toolDurationMs(this.save.relics, 'pickaxe')
      : (this.save.relics?.pickaxe ? 4000 : 9000);
    this._autoMineKey = `${c.tx}/${c.ty}/${c.ix}/${c.iy}`;
    // energyRefund = 0: nothing was charged up-front, so a tap-bail has nothing
    // to refund (it just cancels the dig). The spend lands at the dig instant.
    this.startWorkProgress(wx, wy, () => {
      // Energy can have drained mid-wheel (monsters chip away at it during the
      // up-to-9s dig) even though the gate above passed at start — re-check at
      // completion and bail with no dig/loot if it no longer affords, same as
      // every other spendEnergy bail (flash already fired inside spendEnergy).
      if (!this.spendEnergy(cost, this.viewCenterX, this.viewCenterY, { ix: cellIX, iy: cellIY })) {
        this._followPaused = true;   // out of energy — stop chewing the wall
        this._autoMineKey = null;
        return;
      }
      this.digCaveWall(c.tx, c.ty, c.ix, c.iy, cellIX, cellIY);
      // The wall's own table (interactables.js caveWallDrop), the one a
      // tapped dig pays too.
      const qty = caveWallDrop(this);
      this._autoMineKey = null;
      persistSave(this.save);
      const item = (typeof ITEM_BY_ID !== 'undefined') ? ITEM_BY_ID['rubble'] : null;
      this.flashLoot(`+${qty} ${item?.name || 'Stone'}`, UI_GREEN, 1, 'rubble');
    }, durMs, 0, 'pickaxe');
  }
  // Take a staircase: delta +1 descends, -1 ascends. Snaps the player onto the
  // staircase's cell at the new depth (where a matching stair sits), swaps the
  // active tile cache, repaints the background, and loads the new level.
  changeDepth(delta, stair, options = {}) {
    const target = Math.max(0, (this.depth || 0) + delta);
    if (target === this.depth) return;
    if (this.depth === Arena.DEPTH) {
      if (this.flashAtPlayer) this.flashAtPlayer('Return through the arena portal first.');
      else this.flash?.('Return through the arena portal first.');
      return false;
    }
    const source = stair.elevator ? 'elevator' : stair.descentSource || 'stairs';
    const caveFall = !!options.fall;
    if (!caveFall && !DungeonProgression.canUseDescent(this.save, this.depth || 0, target, source)) {
      const message = WorldGen.floorProfile(target).entryKey ? 'Complete five arena trials to unlock the fifth depth.' : 'Use a rope or repair the elevator to go deeper.';
      if (this.flashAtPlayer) this.flashAtPlayer(message); else this.flash?.(message);
      return false;
    }
    // Can't descend on an empty tank — you'd just pass out down there. Climbing
    // up is always allowed (it's how you escape exhaustion).
    if (source !== 'sinkhole' && delta > 0 && !caveFall && (this.save.energy ?? 0) <= 0) {
      if (this.flashAtPlayer) this.flashAtPlayer('Too tired to go down.'); else this.flash?.('Too tired to go down.');
      return;
    }
    // Leaving the portal's destination by any other route closes the return.
    if (this.save.sapphireReturn && target !== this.save.sapphireReturn.depth) {
      delete this.save.sapphireReturn;
    }
    this.depth = target;
    this.save.depth = target;
    WorldGen.setDepth(target);
    // The surface's roof signs belong to the floor just left (render.js).
    Render.hideRoofSigns(this);
    this._clearMarkers();
    // GPS-mirror: keep the same world coordinates, just snap feet onto the stair.
    this.playerM.x = stair.x - this.startWorldM.x;
    this.playerM.y = stair.y - this.startWorldM.y - this.feetOffsetM;
    // Reset target-follow: any in-flight auto-mine is dropped, and the target
    // starts coincident with the body (syncMoveTarget, below) so the two don't
    // diverge until the player steers or the next GPS fix lands.
    if (this._workProgress && this._autoMineKey) this.cancelWorkProgress();
    this._autoMineKey = null;
    // A fight doesn't follow you up the stairs: drop any auto-engaged wheel and
    // the shots still in the air, or they'd carry on against a foe on a level
    // you just left.
    this._shots = [];
    this._nextShotT = {};
    this._turretNextT = {};
    this._turretScan = null;
    this.syncMoveTarget();
    this.cameras.main.setBackgroundColor(target > 0 ? '#0a0a12' : '#000');
    this.ensureTilesAround().catch(() => {});
    this.flash(target > 0 ? `Descended — depth ${target}` : 'Back on the surface',
               this.viewCenterX, this.viewCenterY);
    persistSave(this.save);
    if (source === 'sinkhole' || caveFall) return true;
    // The FIRST time a save goes below the surface tells its story. Every way
    // down (stairs, rope, the sapphire portal) comes through here, and a busy
    // screen returns false unmarked (the story ledger), so the next descent
    // asks again.
    const arrivalStory = WorldGen.floorProfile(target).arrivalStory;
    if (delta > 0 && !caveFall && arrivalStory === 'dungeon_stone') {
      this._storySplashOnce('dungeon_stone', { art: 'progression_elevator', title: 'Beneath the roots', body: 'Your pick strikes solid stone. Dwarven lamps and pale groves glimmer beyond the passages you dig.' });
    } else if (delta > 0 && arrivalStory === 'dungeon_underdark') {
      this._storySplashOnce('dungeon_underdark', { art: 'progression_portal', title: 'The Underdark', body: 'The walls fall away into a barren cavern. Pale fungi glow across the open ground.' });
    } else if (delta > 0 && arrivalStory === 'dungeon_city') {
      this._storySplashOnce(arrivalStory, { art: 'cave_first', title: 'The goblin city', body: 'The streets above continue beneath the earth. Goblin voices echo between the stone foundations.' });
    } else if (delta > 0 && arrivalStory === 'dungeon_haunted') {
      this._storySplashOnce(arrivalStory, { art: 'cave_first', title: 'The dead city', body: 'The shape of the town returns in cold stone. Its familiar streets lie silent beneath the earth.' });
    } else if (delta > 0 && arrivalStory === 'dungeon_lava') {
      this._storySplashOnce(arrivalStory, { art: 'cave_first', title: 'The lava stratum', body: 'Heat rises from the foundations. Molten pools glow where buildings stand far above.' });
    } else if (delta > 0 && arrivalStory === 'dungeon_dragon') {
      this._storySplashOnce(arrivalStory, { art: 'cave_first', title: 'The dragon depths', body: 'Beyond the molten stratum, scorched stone stretches into the dark. Something vast has passed this way.' });
    } else if (delta > 0 && !caveFall) {
      this._storySplashOnce('cave', {
        art: 'cave_first',
        title: 'Into the dark',
        body: 'You step into the cold cave. Water drips somewhere in the darkness ahead.',
      });
    }
  }

  // Every collapse tells this beat before its existing outcome panel.
  _deathStory(onDismiss) {
    this.showMessageModal({
      art: 'death_memories', kind: 'story', title: 'Fading memories',
      body: 'You desperately try to hold onto your memories... your vision goes dark and red.',
      okLabel: 'Next', mustAcknowledge: true, onDismiss,
    });
  }
  // Black out at 0 energy underground and wake on the surface. Keeps the same
  // world coordinates (GPS re-asserts position up top); the player wakes still
  // drained, so they must rest before heading back down (changeDepth gate).
  // Passing out also costs HALF the purse — floored, so it can't go negative
  // and a broke player loses nothing further. A real cost for running the
  // tank dry is what makes "rest first" a warning worth heeding rather than a
  // free teleport home.
  _passOutToSurface() {
    if (this.depth === Arena.DEPTH) this.exitArena();
    this._passingOut = true;
    if (this._workProgress) this.cancelWorkProgress();
    this._autoMineKey = null;
    this._shots = [];              // nothing you loosed down there follows you up
    this._nextShotT = {};
    this._turretNextT = {};
    this._turretScan = null;
    delete this.save.sapphireReturn;
    this._clearMarkers();
    this.depth = 0;
    this.save.depth = 0;
    WorldGen.setDepth(0);
    // Same world coordinates, now on the surface — park the target on the body
    // so the walk up top doesn't start by chasing the cave target we woke with.
    this.syncMoveTarget();
    this.cameras.main.setBackgroundColor('#000');
    this.ensureTilesAround().catch(() => {});
    const lost = Math.floor((this.save.money ?? 0) / 2);
    if (lost > 0) addMoney(this.save, -lost);
    persistSave(this.save);
    this._deathStory(() => this.showChestRewardModal({
      kind: 'rest',
      header: 'Exhausted',
      iconHTML: '<span style="font-size:42px">😵</span>',
      name: 'You pass out from exhaustion and wake up on the surface.',
      sub: lost > 0 ? `Lost ${this.moneyHTML(lost)} while you were out cold.` : undefined,
      color: '#ff8c3b', accent: '#ff8c3b',
      onDismiss: () => { this._passingOut = false; },
    }));
  }
  // Hard mode's surface exhaustion: the same half-purse cost as the
  // underground blackout above, but nothing else about it — no cave to wake
  // up from, so position, depth and any in-progress work are all untouched.
  // Easy mode never calls this (see the update() gate).
  _passOutOnSurface() {
    this._passingOut = true;
    const lost = Math.floor((this.save.money ?? 0) / 2);
    if (lost > 0) addMoney(this.save, -lost);
    persistSave(this.save);
    this._deathStory(() => this.showChestRewardModal({
      kind: 'rest',
      header: 'Exhausted',
      iconHTML: '<span style="font-size:42px">😵</span>',
      name: 'You collapse from exhaustion.',
      sub: lost > 0 ? `Lost ${this.moneyHTML(lost)} while you were out cold.` : undefined,
      color: '#ff8c3b', accent: '#ff8c3b',
      onDismiss: () => { this._passingOut = false; },
    }));
  }
  // Guarantee an UP staircase (and never a DOWN one) on the home cell of every
  // cave level, so the player can always climb back toward the surface from the
  // starting house. Idempotent — runs on each (re)load of the home tile.
  //   NOTHING ELSE STANDS ON A LADDER. The cave build (loadCaveTile) seated
  // its rocks, chests, mushrooms and torches before this cell was a stair, so
  // whatever landed here is cleared; the spawn pass runs AFTER this (buildOne)
  // and culls anything it draws onto the stair (spawnCaveCreatures'
  // heldByPlayer — it is not one of the level's GENERATED objects).
  _ensureHomeUpStair(entry, tx, ty) {
    if (!entry || !entry.grid || typeof HomeArea === 'undefined' || !HomeArea.worldM) return;
    this._laySyntheticUpStair(entry, tx, ty, HomeArea.worldM.x, HomeArea.worldM.y, 'homeup');
  }
  // The same for the STARTER LADDER — the `_synthetic` down-stair
  // _provisionStarterHome seats beside Home (a frozen `ladder` record in
  // save.starterHome). loadCaveTile mirrors only GENERATED down-stairs (a
  // player's own ladder must not reshape the cave everyone else descends
  // into), so the way back up under it is laid here, per player, on every
  // cave level — exactly as the home stair is.
  _ensureLadderUpStairs(entry, tx, ty) {
    const placed = this.save && this.save.starterHome && this.save.starterHome.placed;
    if (!entry || !entry.grid || !Array.isArray(placed)) return;
    for (const rec of placed) {
      if (!rec || rec.k !== 'ladder' || !Number.isFinite(rec.x)) continue;
      this._laySyntheticUpStair(entry, tx, ty, rec.x, rec.y, 'ladderup');
    }
  }
  // One per-player up-stair at world point (wx, wy) on a cave level, when it
  // falls in this tile: floor under it, nothing else on the cell, never a
  // down-stair there. `_synthetic` — a player overlay, never part of the
  // level's generated layer (CLAUDE.md "Every player sees the SAME generated
  // world"), so no spawn anchors on it and no level below mirrors it.
  _laySyntheticUpStair(entry, tx, ty, wx, wy, prefix) {
    const N = entry.cellsPerEdge;
    const tileEdgeM = entry.tileEdgeM;
    if (Math.floor(wx / tileEdgeM) !== tx || Math.floor(wy / tileEdgeM) !== ty) return;
    const mPerCell = tileEdgeM / N;
    const lix = Math.floor((wx - tx * tileEdgeM) / mPerCell);
    const liy = Math.floor((wy - ty * tileEdgeM) / mPerCell);
    if (lix < 0 || liy < 0 || lix >= N || liy >= N) return;
    entry.grid[liy * N + lix] = 24;   // CAVE_FLOOR — the stair must sit on floor
    const cx = tx * tileEdgeM + (lix + 0.5) * mPerCell;
    const cy = ty * tileEdgeM + (liy + 0.5) * mPerCell;
    const half = mPerCell * 0.5;
    const atCell = (o) => Math.abs(o.x - cx) < half && Math.abs(o.y - cy) < half;
    entry.objects = entry.objects || [];
    // No descending from here, and nothing sitting on the ladder: drop every
    // object on this cell but an up-stair, and any wildplant.
    entry.objects = entry.objects.filter(o => !atCell(o) || (o.kind === 'staircase' && o.dir === 'up'));
    if (entry.wildplants) entry.wildplants = entry.wildplants.filter(w => !atCell(w));
    if (!entry.objects.some(o => o.kind === 'staircase' && o.dir === 'up' && atCell(o))) {
      entry.objects.push(WorldGen.makeObject('staircase', cx, cy,
        WorldGen.cellId(`${prefix}_${entry.depth}`, tx, ty, lix, liy),
        { dir: 'up', depth: entry.depth, _synthetic: true }));
    }
  }
  cellAt(wmx, wmy) {
    // Absolute metres → tile-pixel space, through the one conversion
    // (coords.js) every cell index in the game is floored out of.
    const { x: wx, y: wy } = worldMetersToTilePx(this, wmx, wmy);
    const TILE_PX = WorldGen.TILE_PX;
    const tx = Math.floor(wx / TILE_PX), ty = Math.floor(wy / TILE_PX);
    // The tile's OWN grid — its row's cell count (coords.js rowCells).
    const N = rowCells(this, ty);
    const cps = TILE_PX / N;
    const ix = Math.floor((wx - tx * TILE_PX) / cps);
    const iy = Math.floor((wy - ty * TILE_PX) / cps);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    const loaded = !!(entry && entry.grid);
    // ALLOWLISTED raw roadMask read (spawn_gate_sweep.test.js): NOT a spawn
    // decision — cellAt() is a general-purpose cell query (isTillableCell in
    // items.js, the terrain-flavour text in interact.js, an NPC's own
    // walk-blocked test in npc.js all read this .underRoad flag; nothing
    // here places anything). Road-band flag. The terrain grid under-reports
    // roads (QC rules: a way rasterizes exactly ONE cell wide however wide
    // its drawn band really is), so "is this ground road" must come from
    // entry.roadMask — stamped from the same WorldGen.roadOverlayWidthM the
    // overlay strokes with. Checking road TERRAIN alone is the bug, not the
    // fix.
    const underRoad = !!(loaded && entry.roadMask
      && entry.roadMask[iy * N + ix]);
    // cellIX / cellIY: the same cell as an ABSOLUTE key (coords.js encoding) —
    // what dug-wall keys and _popEnergy take. Never tx * N + ix by hand.
    const abs = tileCellToAbs(this, tx, ty, ix, iy);
    return { tx, ty, ix, iy, cellIX: abs.cellIX, cellIY: abs.cellIY, loaded, underRoad,
      type: loaded ? entry.grid[iy * N + ix] : 0 };
  }

  // Debug key T — hop to the nearest standalone (OSM-mapped) tree not yet
  // visited this session, measured from wherever the last hop landed; once
  // every loaded tree has been visited the set clears and the cycle restarts.
  // The debug hop itself: the feet (and the GPS fix, so the walk-home never
  // drags the body back) a little below `o`, the view re-aimed, a note.
  _debugTeleportTo(o, note) {
    this.playerM.x = o.x - this.startWorldM.x;
    this.playerM.y = o.y - this.startWorldM.y + 4;
    this.gpsM = { x: this.playerM.x, y: this.playerM.y };
    this.syncMoveTarget();
    this.flashAtPlayer(note);
  }
  teleportNextIndividualTree() {
    this.disableGpsForSession();
    if (!this._indivTreeVisited) this._indivTreeVisited = new Set();
    // Gather every standalone OSM tree across currently-loaded tiles.
    const all = [];
    WorldGen.forEachItem('objects', (o) => {
      if (o.kind === 'tree' && o.individual) all.push(o);
    });
    if (!all.length) {
      this.flashAtPlayer('no individual trees loaded yet');
      return;
    }
    // Cycle outward: hop to the nearest tree we haven't visited yet. Once we've
    // seen them all, wrap around so the key keeps working. Because each hop
    // measures distance from the *new* position, repeated presses naturally
    // walk you through a cluster rather than ping-ponging.
    let pool = all.filter(o => !this._indivTreeVisited.has(o.id));
    if (!pool.length) { this._indivTreeVisited.clear(); pool = all; }
    const best = this._nearestObject(null, { list: pool });
    this._indivTreeVisited.add(best.id);
    this._debugTeleportTo(best, `→ ${treeSpeciesName(best)} (${this._indivTreeVisited.size}/${all.length})`);
  }

  // Debug-only: jump to the next-nearest POI chest that has a decoration pad,
  // walking outward by distance. First press preferentially seeks the named
  // POI in `_poiTpFirst` if it's loaded.
  teleportNextPoi() {
    this.disableGpsForSession();
    // Deterministic visit key by game cell — matches the render/tap dedupe so the
    // teleport cycle visits exactly the crates you can see. Chest ids are cell-snapped,
    // so duplicates of one POI across tile seams share a cell and count as a single stop.
    const chestKey = (o) => {
      const c = worldMetersToAbsCell(this, o.x, o.y);
      return cellKeyFromAbsCell(c.cellIX, c.cellIY);
    };
    // First press: try to find the named seed POI (e.g. Windermere Park).
    if (this._poiTpVisited.size === 0 && this._poiTpFirst) {
      WorldGen.forEachItem('objects', (o) => {
        if (o.kind !== 'chest' || o.name !== this._poiTpFirst) return;
        this._poiTpVisited.add(chestKey(o));
        // Name the KIND, never the OSM name (unbounded — MAP_MSG_MAX).
        this._debugTeleportTo(o, `→ ${o.poiClass || 'chest'}`);
        return true; // short-circuit
      });
      if (this._poiTpVisited.size > 0) return;
    }
    // Find the nearest unvisited decorated chest, deduped by key.
    const seenKey = new Set();
    const best = this._nearestObject((o) => {
      if (o.kind !== 'chest' || !o.poiClass || !padShapeKeyForPoi(o.poiClass)) return false;
      const k = chestKey(o);
      if (seenKey.has(k)) return false;
      seenKey.add(k);
      return !this._poiTpVisited.has(k);
    });
    const bestKey = best && chestKey(best);
    if (!best) {
      // Out of decorated chests within loaded tiles — reset cycle.
      this._poiTpVisited.clear();
      this.flashAtPlayer('cycle reset — press space');
      return;
    }
    this._poiTpVisited.add(bestKey);
    const { x, y } = playerWorldM(this);
    this._debugTeleportTo(best, `→ ${best.poiClass} ${Math.round(Math.hypot(best.x - x, best.y - y))}m`);
  }

  // ── Toasts ───────────────────────────────────────────────────────────────
  // Every transient in-world message goes through _toast. There used to be
  // five separate builders (flash, _splashEnergyGain, flashLoot, flashJackpot,
  // flashShiny) which between them used three dark backgrounds (#000a, #000c,
  // rgba(0,0,0,.6)), four unrelated font sizes, three stroke weights including
  // none at all, and four padding shapes — so two messages a second apart could
  // look like they came from different games.
  //
  // The tiers below are the differences that are actually meaningful; every
  // other axis is now shared. See TOAST_TIER in this file for the table.
  //
  // Returns the text object so a caller can hang extra tweens on it (the
  // fanfares add a wobble). Options:
  //   tier          which row of TOAST_TIER
  //   x, y          absolute position; default is the viewport centre offset
  //                 by the tier's dy
  //   originY       1 (default) hangs the chip above y; 0 drops it below
  //   color, bg     ink and chip colour
  //   dwellMul      scales hold + fade (a chest open lingers longer)
  //   padExtraLeft  reserve inside the chip for flashLoot's DOM icon
  //   mask          clip to a geometry mask (a world-anchored pop takes the
  //                 map viewport's, like every other world-anchored layer)
  //   stack         false to skip the lift past other toasts
  _toast(text, opts = {}) {
    const S = TOAST_TIER[opts.tier || 'note'];
    const x = opts.x ?? this.viewCenterX;
    const y = opts.y ?? (this.viewCenterY + S.dy);
    const mul = opts.dwellMul || 1;
    // Chip colour: caller override, else the tier's own, else the shared one.
    // A tier may opt out entirely with `bg: null`, so this can't collapse to
    // `opts.bg || S.bg || TOAST_BG` — null is exactly the value that must win.
    const bg = opts.bg !== undefined ? opts.bg
             : (S.bg !== undefined ? S.bg : TOAST_BG);
    const style = {
      ...phaserFontUI(S.font),
      color: opts.color || UI_INK,
      stroke: UI_SHADOW, strokeThickness: S.stroke,
      padding: {
        left: S.pad + (opts.padExtraLeft || 0), right: S.pad,
        top: S.padY, bottom: S.padY,
      },
    };
    if (bg) style.backgroundColor = bg;
    if (S.shadow) {
      style.shadow = {
        offsetX: S.shadow.offsetX, offsetY: S.shadow.offsetY,
        color: UI_SHADOW, blur: S.shadow.blur, fill: true, stroke: true,
      };
    }
    const t = this.add.text(x, y, text, style)
      .setOrigin(0.5, opts.originY ?? 1).setDepth(S.depth);
    // Explicit world positions follow the map; banners/loot stay fixed to UI.
    // Keep the ground anchor separate from head lift, stacking and drift.
    if (opts.x != null && opts.y != null) t._huAnchor = opts.anchor || { x, y };
    else t._huUI = true;
    if (opts.mask) t.setMask(opts.mask);
    // EVERY tier clamps: a tap near an edge must not render half a message.
    t.x = clampTextX(x, t.width, W);
    // Stack instead of overlapping. Do this BEFORE the drift tween is built so
    // the tween captures the final resting y.
    if (opts.stack !== false) this._stackToast(t);
    if (S.pop) {
      t.setScale(S.popScale).setAlpha(0);
      const peak = S.overshoot || 1;
      this.tweens.add({ targets: t, scale: peak, alpha: 1, duration: S.pop, ease: 'Back.Out' });
      // Fanfares overshoot and settle back; the loot pop lands directly.
      if (peak !== 1) {
        this.tweens.add({ targets: t, scale: 1, duration: S.pop, delay: S.pop, ease: 'Sine.InOut' });
      }
    } else if (S.fadeIn) {
      t.setAlpha(0);
      this.tweens.add({ targets: t, alpha: 1, duration: S.fadeIn, delay: 160 });
    }
    // t.y, not the anchor y — _stackToast may have lifted it clear.
    this.tweens.add({
      targets: t, y: t.y - S.rise, alpha: 0,
      duration: Math.round(S.fade * mul), delay: Math.round(S.hold * mul),
      ease: S.ease, onComplete: () => t.destroy(),
    });
    return t;
  }

  // Lift a freshly-built toast until it clears every toast already on screen.
  //
  // The NEW one moves, never the ones already placed. That is not a style
  // choice: a placed toast already owns a tween on its own `y` for the drift,
  // and a second tween on the same property fights it — the toast would snap
  // between the two values for the rest of its life. Walking the newcomer
  // upward past what is already there needs no tween at all.
  //
  // Overlap is tested on real rendered bounds rather than on tier or anchor,
  // so it also catches a note colliding with a loot pop, and leaves two
  // messages at opposite corners alone.
  _stackToast(t) {
    const live = this._liveToasts || (this._liveToasts = []);
    // Drop anything Phaser has already destroyed. The destroy handler below
    // normally does this; the sweep covers a scene teardown that fired none.
    for (let i = live.length - 1; i >= 0; i--) {
      if (!live[i].scene || live[i].active === false) live.splice(i, 1);
    }
    const GAP = 3;
    const ceiling = (this.viewTop ?? 0) + 2;
    const hits = (b) => live.find((o) => {
      const ob = o.getBounds();
      return !(b.right <= ob.left || b.left >= ob.right
            || b.bottom <= ob.top  || b.top  >= ob.bottom);
    });
    // Bounded: a burst of messages must not march off the top of the map. Once
    // the stack reaches the ceiling the newest simply overlaps, which is the
    // old behaviour and still better than a toast nobody can see.
    for (let guard = 0; guard < 6; guard++) {
      const b = t.getBounds();
      const hit = hits(b);
      if (!hit) break;
      const lift = (b.bottom - hit.getBounds().top) + GAP;
      if (b.top - lift < ceiling) break;
      t.y -= lift;
    }
    live.push(t);
    t.once('destroy', () => {
      const i = live.indexOf(t);
      if (i >= 0) live.splice(i, 1);
    });
  }

  // ── Particle bursts (src/particles.js) ─────────────────────────────────
  // Three entry points, one per kind of position. All of them end in
  // Particles.burst, which owns the presets, the lazy emitters and the
  // reduced-motion gate; these only answer "where on screen?".
  //
  // At a SCREEN point — a toast's own x/y (the jackpot and shiny banners).
  // The old _starburst (eight tweened ✦ Text objects) lived here.
  _burstAt(kind, x, y) {
    if (typeof Particles === 'undefined') return 0;
    return Particles.burst(this, kind, x, y);
  }

  // At a WORLD point (absolute metres — a planted crop's x/y). Projected
  // through worldMetersToScreen at fire time, never off the player, so a peek
  // drag can't tear the puff off the thing it marks (QC rules: "where do I
  // DRAW this?" goes through the projection). Gated on the viewport with a
  // cell of margin: the crop tick advances plants the player is nowhere near,
  // and a burst nobody sees still costs the pool.
  // `opts` is handed straight to Particles.burst — ringPx (throw them off a
  // ring of that radius rather than out of the one point), count, colour.
  // The viewport gate grows with the ring: a building whose centre is off the
  // edge still throws sparks off the wall that isn't.
  _burstAtWorld(kind, wmx, wmy, opts) {
    if (typeof Particles === 'undefined' || !this.worldMetersToScreen) return 0;
    if (!this.startWorldM || !this.originPx) return 0;
    const p = this.worldMetersToScreen(wmx, wmy);
    const margin = CELL_PX + Math.max(0, (opts && opts.ringPx) || 0);
    if (!p || !Particles.onScreen(this, p.x, p.y, margin)) return 0;
    return Particles.burst(this, kind, p.x, p.y, opts);
  }

  // At an absolute CELL: its centre, then as above.
  _burstAtCell(kind, ix, iy) {
    if (ix == null || iy == null || typeof absCellCenterMeters !== 'function') return 0;
    if (!this.startWorldM || !this.originPx) return 0;
    const c = absCellCenterMeters(this, ix, iy);
    return this._burstAtWorld(kind, c.x, c.y);
  }

  // ── THE BLAST: one restoration fanfare, at any size ────────────────────
  // Something in the world came back — a street rebuilt, a wreck pulled back into
  // a house — and the moment is the same moment at two scales. One entry
  // point, four parts, all of them scalable:
  //
  //   the LIGHT   a transient near-white flash on the lightmap
  //               (Lighting.blast), `radiusCells` across, swelling as it
  //               fades over its duration. It is handed WORLD METRES and the
  //               lightmap re-anchors it every frame, so a peek drag leaves
  //               the flash on the ground it went off on (CLAUDE.md's camera
  //               rule) rather than sliding it with the camera.
  //   the CHIPS   debris off the thing, in ITS material (`chips` — the stone
  //               preset for a street, timber for a house; `material`
  //               overrides the preset's colour outright).
  //   the SPARKS  a ring of stars in the moment's own colour (`sparks`).
  //   the GATHER  (`gather`, optional) the opposite of the chips: material
  //               pulled BACK toward the point rather than kicked off it — a
  //               converging particles.js preset (`converge: true`), the one
  //               piece of this fanfare that reads as a REPAIR rather than an
  //               impact. The street is the only caller that asks for it.
  //               `gatherPts` (optional, WORLD METRES) spreads its sink
  //               across several points — a restored road SECTION, not one
  //               dot on it — projected here and handed on as particles.js's
  //               `opts.targets`; without it every particle still converges
  //               on the one point every other part of the blast uses.
  //
  // `ringPx` is what makes the particles fit the thing: 0 (a stone) throws
  // them out of the one point, and a building's half-extent throws them off
  // its WALLS, with the count scaled to the ring (particles.js burstCount).
  // `colour` is the LIGHT's, if the flash should not be the default white.
  //
  // Every part no-ops cleanly with no Phaser, no fx layer and no projection,
  // so the headless harness can drive the callers.
  _blastAt(wmx, wmy, opts) {
    if (!Number.isFinite(wmx) || !Number.isFinite(wmy)) return 0;
    const o = opts || {};
    const ringPx = (o.ringPx > 0) ? o.ringPx : 0;
    if (typeof Lighting !== 'undefined' && Lighting.blast) {
      Lighting.blast(this, wmx, wmy, {
        radiusCells: o.radiusCells, colour: o.colour, durationMs: o.durationMs,
      });
    }
    const popts = { ringPx, colour: o.material };
    if (Array.isArray(o.gatherPts) && o.gatherPts.length && this.worldMetersToScreen) {
      const targets = o.gatherPts.map((q) => this.worldMetersToScreen(q.x, q.y)).filter(Boolean);
      if (targets.length) popts.targets = targets;
    }
    let n = 0;
    if (o.chips)  n += this._burstAtWorld(o.chips,  wmx, wmy, popts);
    if (o.sparks) n += this._burstAtWorld(o.sparks, wmx, wmy, popts);
    if (o.gather) n += this._burstAtWorld(o.gather, wmx, wmy, popts);
    return n;
  }

  // Where a blast for `house` goes off and how big it is. The footprint is the
  // building's SOURCE ring (entry.buildingShapes, keyed by the same ownerKey
  // the house's id is minted as — the key building_overlay.js draws the
  // polygon under), in tile-local metres, so its bounding box is the real
  // outline rather than the sprite's cell. Failing that (a house whose tile
  // has been evicted, or a synthetic trailer) the polygon area the object
  // carries stands in as a square, and failing THAT one cell.
  //
  // Returns { x, y } absolute metres, `radiusCells` (the half-diagonal, plus
  // BLAST_HOUSE_PAD_CELLS so the light clears the roof) and `ringPx` (the mean
  // half-extent, in px — the wall the sparks come off).
  _houseBlastGeometry(house) {
    const cellM = this.cellM || 1;
    const buildingKey = house?.castle || house?.id;
    let cx = house?.x, cy = house?.y;
    let halfW = null, halfH = null;
    try {
      if (buildingKey && typeof WorldGen !== 'undefined' && WorldGen.tileCache) {
        for (const [tkey, e] of WorldGen.tileCache) {
          if (!e || !e.buildingShapes || !e.tileEdgeM) continue;
          // The tile's own origin, off its cache key (`Z/tx/ty`) — never off
          // house.x, which sits a hair the wrong side of the seam for a
          // building whose polygon lives in the neighbouring tile.
          const kp = String(tkey).split('/');
          const ox = (+kp[1]) * e.tileEdgeM, oy = (+kp[2]) * e.tileEdgeM;
          if (!Number.isFinite(ox) || !Number.isFinite(oy)) continue;
          for (const sh of e.buildingShapes) {
            if (!sh || sh.key !== buildingKey || !sh.ring || sh.ring.length < 6) continue;
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (let i = 0; i < sh.ring.length; i += 2) {
              const rx = sh.ring[i], ry = sh.ring[i + 1];
              if (rx < x0) x0 = rx;
              if (rx > x1) x1 = rx;
              if (ry < y0) y0 = ry;
              if (ry > y1) y1 = ry;
            }
            halfW = (x1 - x0) / 2; halfH = (y1 - y0) / 2;
            cx = ox + (x0 + x1) / 2; cy = oy + (y0 + y1) / 2;
            break;
          }
          if (halfW != null) break;
        }
      }
    } catch (_) { halfW = null; }
    if (halfW == null && house && house.area > 0) {
      halfW = halfH = Math.sqrt(house.area) / 2;     // a square of the same area
    }
    if (!(halfW > 0) || !(halfH > 0)) { halfW = halfH = cellM / 2; }   // one cell
    const halfDiagCells = Math.hypot(halfW, halfH) / cellM;
    return {
      x: cx, y: cy, halfW, halfH,
      radiusCells: halfDiagCells + BLAST_HOUSE_PAD_CELLS,
      ringPx: ((halfW + halfH) / 2) * CELL_PX / cellM,
    };
  }

  // Small status message, placed where the player tapped so it stays attached
  // to the thing they touched. `color` is optional — omit for the default ink.
  flash(text, x, y, color, anchor) {
    this._offerToastLog?.push({ text, color });   // a repeat offer reprints it (showOfferModal)
    this._toast(text, { tier: 'note', x, y, color, anchor });
  }

  // A note ABOUT a thing on the map that isn't where the finger is — a
  // creature that slipped the net (it has moved since the tap), a landmark's
  // quest tick. Seated on the absolute CELL under world point (wmx, wmy) by
  // the same seat as the cell numbers (_energyPopAt: clear of the cell's top
  // edge, or of the player's head on their own cell), never at
  // viewCenterX/Y, which is the camera, not the cell. Falls back to the
  // toast's centred default when nothing projects.
  flashAtWorld(text, wmx, wmy, color) {
    if (this.startWorldM && this.originPx && typeof worldMetersToAbsCell === 'function') {
      const c = worldMetersToAbsCell(this, wmx, wmy);
      this.flashAtCell(text, c.cellIX, c.cellIY, color);
    } else this.flash(text, undefined, undefined, color);
  }
  // The same note, for a known absolute cell (a wall of fire's middle cell).
  flashAtCell(text, ix, iy, color) {
    const at = this._energyPopAt(ix, iy);
    this.flash(text, at.x, at.y, color, at.anchor);
  }
  // A note about the player's BODY ("You catch fire!") — over the
  // character's head at scene.playerScreen() (which follows a peek drag),
  // clear of the energy pop that hangs at ENERGY_POP_HEAD_PX; never at
  // viewCenterX/Y. The toast's centred default when nothing projects.
  flashAtPlayer(text, color) {
    const ps = this.playerScreen ? this.playerScreen() : null;
    const ok = !!ps && isFinite(ps.x) && isFinite(ps.y);
    this.flash(text, ok ? Math.round(ps.x) : undefined,
      ok ? Math.round(ps.y) - ENERGY_POP_HEAD_PX - 22 : undefined, color, ok ? ps : undefined);
  }

  // ── Energy pops ──────────────────────────────────────────────────────────
  // Every "+N⚡" / "−N⚡" the player can read goes through here, and it is
  // placed ON THE CELL the change belongs to: `opts.ix/iy`, an absolute cell —
  // the plot a till just paid for, the wall a dig just cost — defaulting to the
  // player's own cell when the change is to the body (a rest tick, a slime's
  // leech, an offline refill). The number hangs just clear of that cell's top
  // edge (or of the player's head, on their own cell — see ENERGY_POP_HEAD_PX),
  // which is what tells the eye WHICH cell earned or paid it. The number is
  // the whole mark: until Sep 2026 a thin outline in the same ink also ticked
  // on the cell under it, which read as a flicker of red or green damage on
  // whatever you had just tapped. Don't add a ring back.
  //
  // Seated through the projection (_energyPopAt → worldMetersToScreen /
  // playerScreen), never off viewCenterX/Y: until Sep 2026 the rest splash was
  // a note tier at the viewport centre minus 70px — two cells over anyone's
  // head, and under a peek drag two cells from nowhere in particular — and the
  // slime / monster drains sat 40px above the same point. Falls back to the
  // toast's own centred default when the cell can't be projected (a headless
  // scene, a splash before the camera exists). Text comes from the delta's
  // sign; `opts.label` is appended ("−6⚡ 🟢 slime") and `opts.text` replaces
  // it outright.
  _popEnergy(delta, opts = {}) {
    if (!delta || !this.add) return null;
    const gain = delta > 0;
    const n = Math.abs(delta);
    const text = opts.text ?? `${gain ? '+' : '−'}${n}⚡${opts.label ? ` ${opts.label}` : ''}`;
    const color = opts.color || (gain ? UI_GREEN : UI_DANGER_INK);
    let ix = opts.ix, iy = opts.iy;
    if ((ix == null || iy == null) && this.startWorldM && this.originPx
        && typeof playerReachCell === 'function') {
      const p = playerReachCell(this);
      ix = p.cellIX; iy = p.cellIY;
    }
    return this._popCellNumber(text, color, ix, iy);
  }

  // Any short number ON a cell — the energy pops above, and the "+1" on the
  // cell a coin was just picked from (interact.js 'coindrop'). Seats the text
  // by _energyPopAt (clear of the cell's top edge, or of the player's head on
  // their own cell) and wears the `cell` tier — the seating is what points at
  // the cell, so nothing is drawn ON the ground. Falls back to the toast's
  // centred default when (ix, iy) can't be projected.
  _popCellNumber(text, color, ix, iy) {
    if (!this.add) return null;
    const at = this._energyPopAt(ix, iy);
    return this._toast(text, { tier: 'cell', color, ...at });
  }

  // TAX DELIVERY (Houses.collectTax has already paid the purse; this is only
  // the show). Up to TAX_COIN_FLIGHT.maxCoins coins lift off the building's
  // drawn body — `fromWM` (world metres), raised `liftPx` — and arc to the
  // player, chasing the body each frame so a walk away doesn't strand them;
  // when the last one lands, "+N tax" pops on the head. Coins stay at their
  // native size (Render.COIN_DROP_PX), like the ground piles. No scene,
  // texture or motion budget: just the pop.
  _flyTaxCoins(fromWM, amount, liftPx = CELL_PX) {
    if (!(amount > 0)) return;
    const pop = () => this._popEnergy(amount, { text: `+${amount} tax`, color: UI_GOLD });
    const F = TAX_COIN_FLIGHT;
    const s0 = fromWM && this.add && this.tweens && this.textures?.exists?.('coin_drop') && !this._reducedMotion
      ? this.worldMetersToScreen(fromWM.x, fromWM.y) : null;
    if (!s0 || !isFinite(s0.x) || !isFinite(s0.y)) { pop(); return; }
    const n = Math.min(amount, F.maxCoins);
    let landed = 0;
    for (let i = 0; i < n; i++) {
      // A small fan, so ten coins read as ten and not one.
      const x0 = Math.round(s0.x + (n > 1 ? (i / (n - 1) - 0.5) * F.spreadPx : 0));
      const y0 = Math.round(s0.y - liftPx);
      const img = this.add.image(x0, y0, 'coin_drop').setOrigin(0.5, 0.5).setDepth(F.depth);
      img.setScale(Render.COIN_DROP_PX / (img.width || Render.COIN_DROP_PX));
      const t = { k: 0 };
      this.tweens.add({
        targets: t, k: 1, duration: F.flightMs, delay: i * F.staggerMs, ease: 'Sine.InOut',
        onUpdate: () => {
          const ps = this.playerScreen?.();
          if (!ps || !isFinite(ps.x)) return;
          const tx = ps.x, ty = ps.y - F.chestPx;
          img.setPosition(Math.round(x0 + (tx - x0) * t.k),
            Math.round(y0 + (ty - y0) * t.k - F.arcPx * Math.sin(Math.PI * t.k)));
        },
        onComplete: () => { img.destroy(); if (++landed === n) pop(); },
      });
    }
  }

  // Small green "+N⚡" on the player when energy is RECOVERED (passive rest,
  // offline rest). No-ops before the viewport centre is known.
  _splashEnergyGain(amount) {
    if (!(amount > 0) || this.viewCenterX == null) return;
    this._popEnergy(amount);
  }

  // Is (ix, iy) the cell the player is standing on? The test _energyPopAt
  // reads to anchor a body pop on the character (their head) rather than on
  // the ground, so a rest tick, a leech or a spend underfoot hangs where the
  // player already is.
  _isPlayerCell(ix, iy) {
    if (ix == null || iy == null) return false;
    if (!this.startWorldM || !this.originPx || typeof playerReachCell !== 'function') return false;
    const p = playerReachCell(this);
    return ix === p.cellIX && iy === p.cellIY;
  }

  // Where an energy pop for abs cell (ix, iy) hangs its text. The player's
  // own cell anchors on the BODY (playerScreen — the feet, which a peek drag
  // slides with the ground) and clears the head; any other cell clears the
  // cell's top edge. Returns {} — the toast's centred default — when nothing
  // can be projected.
  _energyPopAt(ix, iy) {
    if (ix == null || iy == null) return {};
    if (!this.startWorldM || !this.originPx || typeof playerReachCell !== 'function') return {};
    if (this._isPlayerCell(ix, iy) && this.playerScreen) {
      const ps = this.playerScreen();
      if (!ps || !isFinite(ps.x) || !isFinite(ps.y)) return {};
      return { x: Math.round(ps.x), y: Math.round(ps.y) - ENERGY_POP_HEAD_PX, anchor: ps };
    }
    return this._cellToastAt(ix, iy, CELL_PX / 2 + ENERGY_POP_LIFT_PX);
  }

  // The absolute cell under a SCREEN point — a tap's own coordinates, so a
  // spend can be shown on the cell that was tapped (screenToWorldMeters is the
  // peek-aware inverse of the projection every tap gate already uses). Null
  // before the camera exists.
  _cellAtScreen(sx, sy) {
    if (sx == null || sy == null || !this.startWorldM || !this.originPx) return null;
    if (typeof worldMetersToAbsCell !== 'function' || !this.screenToWorldMeters) return null;
    const w = this.screenToWorldMeters(sx, sy);
    if (!w || !isFinite(w.x) || !isFinite(w.y)) return null;
    const c = worldMetersToAbsCell(this, w.x, w.y);
    return { ix: c.cellIX, iy: c.cellIY };
  }


  // Shared rest-energy accumulator. Adds `gain` energy onto the named fractional
  // accumulator field (bankWhole), spends whole points into save.energy
  // (capped at maxE), and hands the gain to the drain roll-up for its
  // throttled green "+N⚡". Used by BOTH indoor/home rest and campfire warmth
  // so the two share one mental model (and one bug surface). `quiet` banks
  // the pips with no splash at all — not now, not on the way out: the walk
  // through Home (update()'s settledHome). The bar still moves.
  _accrueRestEnergy(accrueKey, gain, maxE, quiet = false) {
    const pip = bankWhole(this, accrueKey, gain);
    if (pip <= 0) return;
    const beforeE = this.save.energy ?? 0;
    Energy.set(this.save, beforeE + pip, maxE);
    const gainedE = this.save.energy - beforeE;
    if (gainedE > 0 && !quiet) {
      this._bankDrain('rest', gainedE);
    }
    if (this.updateEnergyDOM) this.updateEnergyDOM();
  }

  // Every object of `kind` in the 3×3 tile ring about `pc` (the turrets, the
  // houses, the vista scopes), off one per-tile derived index each.
  _forEachDerivedNear(pc, kind, fn) {
    for (let dty = -1; dty <= 1; dty++) {
      for (let dtx = -1; dtx <= 1; dtx++) {
        const e = WorldGen.tileCache.get(WorldGen.tileKey(pc.tx + dtx, pc.ty + dty));
        if (!e) continue;
        for (const o of derivedObjects(e, `_${kind}s`, (o) => o.kind === kind)) fn(o);
      }
    }
  }

  // True if world point (wx,wy) is within `cells` cells of ANY entry (a {x,y})
  // in save[listKey]. Shared by fauna aversion: scarecrows repel crows/deer and
  // campfires repel the surface slime plus the cave's entry-level monsters
  // (FIRE_WARD_MAX_DEPTH), all at the same radius, so the wander/flight target
  // pickers funnel through one check instead of three copies of the loop.
  // Is a VIEWPOINT's scope (src/scenic.js) within `cells` of (wx, wy)? The
  // campfire rest's second reason (update()'s `fireside`). Surface only; the
  // 3x3 tiles round the feet, each tile's scopes listed once per entry (a
  // rebuilt entry lists its own — generated, re-derived).
  _nearVista(wx, wy, cells) {
    if ((this.depth ?? 0) !== 0 || typeof WorldGen === 'undefined' || !this.playerToWorldCell) return false;
    const r2 = (cells * this.cellM) * (cells * this.cellM);
    let near = false;
    this._forEachDerivedNear(this.playerToWorldCell(), 'vista_scope', (o) => {
      const dx = o.x - wx, dy = o.y - wy;
      if (dx * dx + dy * dy < r2) near = true;
    });
    return near;
  }

  _nearAny(listKey, wx, wy, cells) {
    const list = this.save[listKey];
    if (!list || !list.length) return false;
    const r2 = (cells * this.cellM) * (cells * this.cellM);
    const now = Date.now();
    for (const e of list) {
      if (listKey === 'fires' && !Campfires.active(e, now)) continue;
      // Wards (scarecrows / fires) only repel on their own level — the world is
      // GPS-mirrored across depths, so a surface ward must not reach a cave
      // creature at the same (x, y). See src/placed_floor.js.
      if (!PlacedFloor.onDepth(e, this.depth)) continue;
      const dx = e.x - wx, dy = e.y - wy;
      if (dx * dx + dy * dy < r2) return true;
    }
    return false;
  }

  // Bigger, longer-dwelling pop for loot pickups (chest opens, treasure X, harvest, debris).
  // Brief scale-up then a slow drift + fade. Always rendered at the player's viewport center
  // so the eye doesn't have to chase it back to where the X used to be.
  // dwellMul scales the hold + fade portion (chest opens use 1.25 for a longer read).
  // iconEl: an optional pre-rendered 28px icon element. Used for forged GEAR
  // (pick / axe / armor), whose art comes from gearIconHTML rather than the
  // ITEM_BY_ID-only renderItemIcon that the `itemId` path uses.
  flashLoot(text, color = UI_GOLD, dwellMul = 1, itemId = null, iconEl = null) {
    this._offerToastLog?.push({ text, color, itemId, loot: true });   // reprinted in a repeat offer's dialog
    // Loot icon = DOM overlay using the same CSS-background renderer the
    // inventory uses. Going through scene.add.image(sheet) would demand
    // every icon sheet be preloaded into Phaser textures (egg / milk /
    // fish / fruit / etc.); the inventory doesn't need that, it draws
    // straight from disk via background-image. The DOM icon is appended
    // to <body> (matching the inventory bar's anchoring) and re-positioned
    // each frame against #game's CSS-scaled bounding rect.
    iconEl = iconEl || (itemId && this.renderItemIcon
      ? this.renderItemIcon(itemId, 28, 'block') : null);
    const ICON_PX = 28;       // displayed icon side
    const ICON_GAP = 8;       // gap between icon and text inside the bg
    const RESERVE = iconEl ? ICON_PX + ICON_GAP : 0;
    const t = this._toast(text, { tier: 'gain', color, dwellMul, padExtraLeft: RESERVE });
    // THE TIER BADGE (items.js tierBadgeHTML): the item's rarity word on its
    // ore's colour, hung off the toast's right edge and tracked with it, so
    // every "you got something" says how good it is. Same overlay lane as
    // the icon (the .loot-toast-icon class hides both under a dialog).
    let badgeEl = null;
    if (iconEl && itemId && typeof tierBadgeHTML === 'function' && typeof itemTierOf === 'function') {
      const html = tierBadgeHTML(itemTierOf(itemId), 9);
      if (html) {
        badgeEl = document.createElement('span');
        badgeEl.innerHTML = html;
        badgeEl.className = 'loot-toast-icon';
        badgeEl.style.cssText = 'position:fixed;left:0;top:0;z-index:102;pointer-events:none;opacity:0;'
          + 'transform-origin:left center;white-space:nowrap;line-height:0;';
      }
    }
    if (iconEl) {
      // The 'block' icon came back as inline-block — restyle as a fixed
      // overlay we can absolute-position with transform.
      iconEl.classList.add('loot-toast-icon');   // body.modal-open hides it (index.html)
      iconEl.style.position = 'fixed';
      iconEl.style.left = '0px';
      iconEl.style.top  = '0px';
      iconEl.style.zIndex = '102';
      iconEl.style.pointerEvents = 'none';
      iconEl.style.opacity = '0';
      iconEl.style.transformOrigin = 'center center';
      document.body.appendChild(iconEl);
      if (badgeEl) document.body.appendChild(badgeEl);
      // Re-place every frame so the icon tracks the text through pop-in,
      // hold, and drift-up. Cheap — getBoundingClientRect + transform set.
      const gameEl = document.getElementById('game');
      const placeIcon = () => {
        // Runs on the scene 'update' event — INSIDE Phaser's RAF callback but
        // outside MapScene.update()'s try/catch, so a throw here would escape
        // and freeze the whole loop. If the text is already destroyed (a tween
        // onComplete / scene shutdown race could fire between frames), detach
        // and bail; wrap the rest so a transient layout error can't kill taps.
        if (!t || !t.scene || t.active === false) {
          this.events.off('update', placeIcon);
          iconEl.remove();
          badgeEl?.remove();
          return;
        }
        try {
          const r = gameScreenRect() || gameEl.getBoundingClientRect();
          const sx = r.width  / W;   // current CSS scale (uniform — same value either axis)
          const sy = r.height / H;
          const b = t.getBounds();   // Phaser/game coords
          const reserveCentreFromLeft = (10 + RESERVE / 2) * t.scaleX;
          const cx = b.left + reserveCentreFromLeft;
          const cy = (b.top + b.bottom) / 2;
          const px = r.left + cx * sx;
          const py = r.top  + cy * sy;
          // Match the text's current scale (0.6 → 1.0 during pop-in) and alpha.
          iconEl.style.transform =
            `translate(${Math.round(px - ICON_PX / 2)}px, ${Math.round(py - ICON_PX / 2)}px) scale(${t.scaleX})`;
          iconEl.style.opacity = String(t.alpha);
          if (badgeEl) {
            // Just past the text's right edge, on its centre line.
            const bx = r.left + (b.right + 6 * t.scaleX) * sx;
            badgeEl.style.transform = `translate(${Math.round(bx)}px, ${Math.round(py)}px) scale(${t.scaleX})`;
            badgeEl.style.opacity = String(t.alpha);
          }
        } catch (_) { /* keep the loop alive; the destroy handler will clean up */ }
      };
      this.events.on('update', placeIcon);
      // Clean up alongside the text — covers normal completion AND any
      // early scene shutdown (Phaser destroys all GOs on stop).
      t.once('destroy', () => {
        this.events.off('update', placeIcon);
        iconEl.remove();
        badgeEl?.remove();
      });
      placeIcon();
    }
  }

  // Jackpot fanfare for rarity.js' boost-chain rewards. Fires on any jackpot
  // (+1 or larger) since rarity.js now gates the geometric chain at a low
  // jackpotEntryP (~16%) so each fanfare feels earned. Call AFTER flashLoot
  // — stacks above the loot pop at depth 110.
  //
  // `text` overrides the headline (the slot machine's JACKPOT / THREE STARS).
  // While a dialog is open — a chest ceremony, the slot machine — the canvas
  // toast would sit hidden BEHIND it, so the fanfare is set in the DOM above
  // the dialog instead (_domFanfare), in the same colours, larger.
  flashJackpot(n, text) {
    if (!n || n < 1) return;
    const headline = text || `✨ JACKPOT +${n} ✨`;
    if (this._dialogOpen()) { this._domFanfare(headline, UI_GOLD, '#3a1f5a'); return; }
    if (!this.add) return;
    try {
      const t = this._toast(headline,
        { tier: 'fanfare', color: UI_GOLD, bg: '#3a1f5a' });
      this.tweens.add({ targets: t, angle: 4, duration: 320, yoyo: true, repeat: 2, delay: 200, ease: 'Sine.InOut' });
      this._burstAt('jackpot', t.x, t.y);
      // …and CONFETTI off the banner: the one preset, once per colour.
      if (typeof Particles !== 'undefined' && Particles.CONFETTI_COLOURS) {
        for (const colour of Particles.CONFETTI_COLOURS) Particles.burst(this, 'confetti', t.x, t.y, { colour });
      }
    } catch (_) {}
  }

  flashEliteAppearance(count, label = 'Elite') {
    if (!this.add || this._dialogOpen()) return false;
    const now = performance.now();
    if (now < (this._eliteFanfareUntil || 0)) return false;
    const banner = this._toast(count > 1 ? 'ELITES APPROACH' : `${label.toUpperCase()} APPROACHES`,
      { tier: 'fanfare', color: UI_GOLD_DEEP, bg: '#350f1b' });
    this._burstAt('eliteArrival', banner.x, banner.y);
    this._eliteFanfareUntil = now + 3200;
    return true;
  }

  // Is a dialog up right now? Read off the DOM, not body.modal-open: that
  // class is synced by a MutationObserver AFTER the tap's handler, and the
  // fanfare fires in the same handler that just mounted the dialog.
  // Is a STORY dialog up — a talk, a letter, a story moment, a memory, or
  // the opening story / how-to overlays? Shops, trades and the like are not:
  // a foe's blow still closes a shop (_closeShopOnHit).
  _storyDialogOpen() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false;
    return [...document.querySelectorAll('.game-modal')].some((el) => el.isConnected
      && (STORY_DIALOG_KINDS.has(el.dataset?.kind) || STORY_DIALOG_IDS.has(el.id))
      && el.style.display !== 'none' && el.getClientRects().length > 0);
  }
  _dialogOpen() {
    if (typeof document === 'undefined') return false;
    // Headless (no DOM query): the mirrored class is all there is to read.
    if (typeof document.querySelectorAll !== 'function') return !!document.body?.classList?.contains('modal-open');
    return [...document.querySelectorAll('.game-modal')]
      .some((el) => el.isConnected && el.style.display !== 'none' && el.getClientRects().length > 0);
  }

  // ── THE CEREMONY QUEUE ────────────────────────────────────────────────────
  // Every dialog that must wait for a clear screen waits HERE: a booth's
  // receipt, a Book's read, the road's greeting, a trail prize, a starter
  // cheer, the first-sale and low-health stories. `_enqueueCeremony(kind,
  // open)` queues `open(done)`; `_drainCeremonies` — on every enqueue, from
  // the modal-gate tick and when a ceremony's `done` is called — opens ONE at
  // a time, the highest kind first (the order below: a receipt before the
  // memories MemoryStory.drain opens after this queue, a read before the
  // next prize), oldest first within a kind, with _dialogOpen() the only
  // busy test. `open` returns false to decline (it opened nothing: the entry
  // is dropped and the next is tried) and otherwise calls `done` when its
  // dialog closes. `key` queues a ceremony once; `hold()` keeps an entry
  // waiting (a prize behind an owed greeting) while later ones may pass;
  // `defer` leaves the first drain to the gate tick (a cheer fired one line
  // before the reward card it must wait behind is mounted).
  _enqueueCeremony(kind, open, { key, hold, defer = false } = {}) {
    const priority = ['receipt', 'read', 'intro', 'prize', 'cheer', 'story'].indexOf(kind);
    if (priority < 0) throw new Error(`unknown ceremony ${kind}`);
    const q = (this._ceremonies ||= []);
    if (key && q.some((c) => c.key === key)) return defer ? false : this._drainCeremonies();
    // `waits`: an unprompted panel the story hold keeps back (_storyHeld).
    // A receipt, a Book read and a cheer answer the player's own act.
    const waits = kind === 'intro' || kind === 'prize' || kind === 'story';
    q.push({ kind, key, hold, open, priority, waits, seq: this._ceremonySeq = (this._ceremonySeq || 0) + 1 });
    return defer ? false : this._drainCeremonies();
  }
  _drainCeremonies() {
    const q = this._ceremonies;
    if (!q?.length || this._ceremonyOpen || this._dialogOpen()) return false;
    q.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    const held = !!this._storyHeld?.();
    const i = q.findIndex((c) => !c.hold?.() && !(held && c.waits));
    if (i < 0) return false;
    const [next] = q.splice(i, 1);
    this._ceremonyOpen = true;
    const done = () => { this._ceremonyOpen = false; this._drainCeremonies(); };
    let opened = false;
    try { opened = next.open(done) !== false; }
    finally { if (!opened) this._ceremonyOpen = false; }
    // A held panel that opens starts the story hold's run: the taps that
    // dismiss it do not hold back the next.
    if (opened && next.waits) this._storyRun = true;
    return opened || this._drainCeremonies();
  }

  // ── THE STORY HOLD ────────────────────────────────────────────────────────
  // Unprompted panels (a returning memory, a story beat, a trail prize or
  // intro, a pet's first story, the fire breath) wait while the player is
  // mid-interaction, not only while a dialog is up: a tap anywhere but the
  // movement stick or the badge is interaction (_noteInteraction); walking
  // is not. After STORY_IDLE_MS without one, or a tap on the badge, the held
  // panels come up in order as a RUN: taps on their own dialogs do not end
  // it, the next tap outside a dialog does. A dialog the player opened (a
  // receipt, a Book read, a neighbour's talk) never waits here. Every
  // deferred lane asks this (MemoryStory.storyHeld); the badge counts what
  // they hold (_pendingStoryCount).
  _storyHeld() {
    if (window.__sandboxSkipStory) return true;
    if (this._dialogOpen()) return true;
    if (this._storyRun) return false;
    return Date.now() - (this._lastInteractionT ?? -Infinity) < STORY_IDLE_MS;
  }
  // The capture-phase pointerdown on the document (_buildStoryBadge).
  _noteInteraction(target) {
    if (target?.closest?.('#move-pad, #gps-pad, #story-badge')) return;
    if (this._storyRun && target?.closest?.('.game-modal')) return;
    this._lastInteractionT = Date.now();
    this._storyRun = false;
  }
  // Panels the hold keeps back, across every deferred lane. Memory panels
  // open only at Home (MemoryStory.drain, atHome): away from it they are not
  // waiting on the hold, so the badge does not offer them — a badge that
  // opened nothing, and a run flag left true for the rest of the trip, was the
  // alternative.
  _pendingStoryCount() {
    if (window.__sandboxSkipStory) return 0;
    const s = this.save || {};
    const memoriesHere = typeof MemoryStory === 'undefined' || MemoryStory.atHome(this);
    return (this._ceremonies || []).filter((c) => c.waits).length
      + (memoriesHere ? (s.memoryStory?.pending?.length || 0) : 0)
      + (window.__sandboxSkipTutorial ? 0 : (s.compassModules?.pending?.length || 0))
      + (s.petStoriesPending?.length || 0)
      + (s.dragonStory?.pending ? 1 : 0);
  }
  // The modal-gate tick, before the lanes drain: an idle clear screen with
  // panels waiting starts the run; an empty queue ends it. Then the badge.
  _tickStoryHold() {
    const n = this._pendingStoryCount();
    if (!n) this._storyRun = false;
    else if (!this._storyRun && !this._storyHeld()) this._storyRun = true;
    this._syncStoryBadge(n);
  }
  // The badge's tap: start the run now and open the first panel.
  _releaseStories() {
    if (this._dialogOpen()) return;
    this._storyRun = true;
    this._drainStoryLanes();
    this._syncStoryBadge(this._pendingStoryCount());
  }
  // Every lane that opens a held panel, in the order the tick runs them.
  _drainStoryLanes() {
    this._drainBadgeStories();
    PetStories.drain(this);
    DragonStory.drain(this);
  }
  _syncStoryBadge(n) {
    const el = this.storyBadgeEl;
    if (!el) return;
    const show = n > 0 && !this._storyRun;
    const vs = this.viewSize || VIEW_CELLS * CELL_PX;
    const key = show ? `${n}|${this.viewLeft ?? 0}|${this.viewTop ?? 0}|${vs}` : '';
    if (this._storyBadgeKey === key) return;
    this._storyBadgeKey = key;
    el.style.display = show ? 'flex' : 'none';
    if (!show) return;
    el.style.left = `${(this.viewLeft ?? 0) + 8}px`;
    el.style.top = `${(this.viewTop ?? 0) + 8}px`;
    el.textContent = `\u{1F4DC} ${n}`;
    el.setAttribute('aria-label', `${n} story panel${n === 1 ? '' : 's'} waiting`);
  }
  _buildStoryBadge() {
    if (typeof document === 'undefined') return;
    ensureStyle('story-badge-style', STORY_BADGE_CSS);
    let el = document.getElementById('story-badge');
    if (!el) {
      el = document.createElement('button');
      el.type = 'button';
      el.id = 'story-badge';
      swallowTaps(el);
      el.addEventListener('click', (e) => { e.stopPropagation(); window.__scene?._releaseStories(); });
      (document.getElementById('game') || document.body).appendChild(el);
      document.addEventListener('pointerdown', (e) => window.__scene?._noteInteraction(e.target), true);
    }
    this.storyBadgeEl = el;
    this._storyBadgeKey = null;
  }

  // The fanfare as HTML, over whatever dialog is open: the canvas toast's
  // purple chip and gold ink at DOM_FANFARE_PX, popping in with the same
  // overshoot, three wobbles, a hold and the same rise-and-fade, with a ring
  // of gold ✦ thrown off it (the 'jackpot' particle preset's count and reach).
  // Reduced motion keeps only a fade. Never takes a tap (pointer-events:none),
  // so it can't cover the dialog's buttons.
  _domFanfare(text, color, bg) {
    if (typeof document === 'undefined') return;
    const host = document.getElementById('game') || document.body;
    const vs = this.viewSize || VIEW_CELLS * CELL_PX;
    const cx = (this.viewLeft ?? 0) + vs / 2;
    const cy = (this.viewTop ?? 0) + Math.round(vs * DOM_FANFARE_Y_FRAC);
    const el = document.createElement('div');
    el.className = 'dom-fanfare';
    el.textContent = text;
    el.style.cssText = `position:absolute;left:${cx}px;top:${cy}px;z-index:300;pointer-events:none;`
      + `white-space:nowrap;font:700 ${DOM_FANFARE_PX}px var(--font-ui);color:${color};`
      + `background:${bg};padding:8px 18px;border-radius:12px;border:2px solid ${color};`
      + `text-shadow:0 2px 0 #000,0 0 12px ${color}99;box-shadow:0 0 28px ${color}88;`
      + 'transform:translate(-50%,-50%);';
    host.appendChild(el);
    // Never wider than the dialog it crowns: a long headline at full size
    // would run off both edges of a phone's map square, so it shrinks to fit.
    const fit = Math.min(1, (vs - 12) / Math.max(1, el.offsetWidth));
    el.style.transform = `translate(-50%,-50%) scale(${fit})`;   // the reduced-motion fade's resting size
    const at = (dy, sc, rot) => `translate(-50%, calc(-50% + ${dy}px)) scale(${sc * fit}) rotate(${rot}deg)`;
    const HOLD_END = 0.76;   // pop + wobble + hold, then the last quarter fades
    const anim = this._reducedMotion
      ? el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: HOLD_END }, { opacity: 0 }],
          { duration: 2900, fill: 'forwards' })
      : el.animate([
          { transform: at(0, 0.2, 0), opacity: 0 },
          { transform: at(0, 1.1, 0), opacity: 1, offset: 0.075, easing: 'ease-in-out' },
          { transform: at(0, 1, 0), offset: 0.15 },
          { transform: at(0, 1, 4), offset: 0.22 },
          { transform: at(0, 1, -4), offset: 0.33 },
          { transform: at(0, 1, 4), offset: 0.44 },
          { transform: at(0, 1, 0), offset: 0.52 },
          { transform: at(0, 1, 0), opacity: 1, offset: HOLD_END, easing: 'ease-in' },
          { transform: at(-60, 1, 0), opacity: 0 },
        ], { duration: 2900, fill: 'forwards' });
    anim.onfinish = () => el.remove();
    if (this._reducedMotion) return;
    for (let i = 0; i < DOM_FANFARE_SPARKS; i++) {
      const sp = document.createElement('div');
      sp.textContent = '✦';
      sp.style.cssText = `position:absolute;left:${cx}px;top:${cy}px;z-index:301;pointer-events:none;`
        + `font:700 ${14 + Math.round(Math.random() * 10)}px var(--font-ui);color:${color};`
        + 'text-shadow:0 0 6px #fff;transform:translate(-50%,-50%);';
      host.appendChild(sp);
      const a = Math.random() * Math.PI * 2;
      const d = 90 + Math.random() * 110;
      const spin = Math.round(Math.random() * 360);
      sp.animate([
        { transform: 'translate(-50%,-50%) scale(1) rotate(0deg)', opacity: 1 },
        { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d + 30}px)) scale(0.2) rotate(${spin}deg)`, opacity: 0 },
      ], { duration: 700 + Math.random() * 400, delay: 120, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'both' })
        .onfinish = () => sp.remove();
    }
  }

  // A rare SHINY find (yellow-tinted flora / tree / animal). Pays 10× the
  // harvested/caught item's value in cash, banks a memory, and fires
  // the shiny fanfare. `baseId` is the plain item id used to read the value
  // (e.g. 'wood', 'apple', 'cow'). Returns the cash awarded.
  awardShinyBonus(baseId, sx, sy) {
    const value = (typeof itemValue === 'function')
      ? itemValue(baseId)
      : (PRICES[baseId] ?? 1);
    const money = Math.max(10, Math.round(value * 10));
    addMoney(this.save, money);
    // A memory: at most ONE per type of interactable (keyed by baseId — the
    // species/kind/produce id); later shinies of the same type still pay the
    // cash windfall but bring back no further memory.
    const name = ITEM_BY_ID[baseId]?.name || Combat.monster(baseId)?.name || baseId;
    const isNew = this._bankDiscovery(baseId, `a shiny ${name}`);
    persistSave(this.save);
    this.flashShiny(money, isNew);
    return money;
  }

  // THE MEMORY LEDGER. One memory per key, ever: `save.discovered` is the
  // set of keys already banked, and this is the only thing that writes it or
  // adds to `save.memories`. Keys are whatever "a thing you can discover once"
  // is — a shiny type's base item id, an elite monster's kind, `house:<id>`
  // for a household's first delivery — all in the one map, so there is one
  // answer to "has this been discovered". Returns true when the memory was
  // banked just now, false when the key was already in the ledger.
  //
  // TWO NUMBERS, ONE LEDGER. Memories recovered = the keys in
  // save.discovered (memoriesTotal); memories UNSPENT = save.memories, a
  // plain counter, which only spendMemories takes from. The HUD chip
  // (updateMemoriesDOM) reads both.
  //
  // EVERY MEMORY HEALS. The moment you feel whole again is literal: the bar
  // goes to the live cap, popped on the body through _popEnergy. A one-shot
  // gain, not a passive rest, so it is not gated on `working`.
  //
  // EVERY BANKED MEMORY TELLS ITS STORY: `label` finishes the sentence "A
  // glimpse of a memory comes back as you find ____" and is queued for the
  // discovery_badge splash. Here, in the one writer, so no memory can land
  // without it. It is QUEUED, never opened on the spot: a memory lands
  // beside other first-time splashes (the first shiny, the first delivery)
  // and opening it first would find those a busy screen and burn nothing —
  // but make them wait a whole shiny. _drainBadgeStories shows the queue
  // one dialog at a time, on a clear screen.
  _bankDiscovery(key, label) {
    const found = this.save.discovered = this.save.discovered || {};
    if (found[key]) return false;
    found[key] = 1;
    this.save.memories = this.memoriesUnspent() + 1;
    const maxE = this.getMaxEnergy();
    const healed = Math.round(maxE - Math.max(0, this.save.energy ?? 0));
    if (healed > 0) {
      Energy.set(this.save, maxE);
      this._popEnergy(healed);
    }
    if (this.updateEnergyDOM) this.updateEnergyDOM();
    if (this.updateMemoriesDOM) this.updateMemoriesDOM();
    MemoryStory.enqueue(this.save, this.memoriesTotal(), label, key);
    this._seatStoryNeighbours();   // a neighbour this memory brings to the trailer
    this.updateObjectiveDOM?.();
    persistSave(this.save);
    return true;
  }

  // Memories recovered, ever — one per key in the ledger.
  memoriesTotal() {
    return Object.keys(this.save.discovered || {}).length;
  }

  // Memories not yet spent (the wizard's currency). Whole, never negative.
  memoriesUnspent() {
    const n = Math.floor(this.save.memories ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  // Spend `n` memories. False (nothing spent) when fewer than n are unspent;
  // on success the counter drops, the HUD chip repaints and the save is
  // written. The ONE place save.memories goes down.
  spendMemories(n) {
    n = Math.floor(n);
    if (!(n > 0)) return false;
    const have = this.memoriesUnspent();
    if (have < n) return false;
    this.save.memories = have - n;
    if (this.updateMemoriesDOM) this.updateMemoriesDOM();
    persistSave(this.save);
    return true;
  }

  // Queue from the shared energy display update, covering damage, work and
  // conditions. Keep the request across a busy dialog, healing or a reload.
  _queueLowHealthStory() {
    if (this.save.storySeen?.['health:low'] || this.save.healthLowPending) return;
    const energy = this.save.energy ?? 0;
    if (!(energy > 0)) return;
    Energy.maxEnergy(this.save);
    if (energy > Energy.tiredThreshold(this.save)) return;
    this.save.healthLowPending = true;
    persistSave(this.save);
  }

  // Earned stories queue once (`key`) and open through the story ledger
  // when the screen clears; the pending flag on the save survives a reload.
  _firstCoinStory() {
    if (!this.save.firstCoinPending || this.save.storySeen?.['coin:first']) return;
    this._enqueueCeremony('story', (done) => {
      if (!this.save.firstCoinPending || this.save.storySeen?.['coin:first']) return false;
      this.showMessageModal({ kind: 'story', title: 'A green coin',
        art: 'coin_first',
        body: 'You find a green coin. The compass now keeps count of your coins.', onDismiss: done,
      });
      // Only successful presentation unlocks the chrome; a busy or failed
      // opening leaves the earned introduction pending across reloads.
      (this.save.storySeen ||= {})['coin:first'] = 1;
      delete this.save.firstCoinPending;
      persistSave(this.save);
      this.updateHUD?.();
      return true;
    }, { key: 'coin:first', defer: true });
  }

  _firstTasteStories() {
    for (const id of this.save.firstTastesPending || []) {
      this._enqueueCeremony('story', (done) => {
        if (!this.save.firstTastesPending?.includes(id)) return false;
        this.showMessageModal({ kind: 'story', title: 'A first taste',
          art: 'food_first_taste',
          body: `A new flavour, a little warmth. You savour every bite.\n\n+${Energy.tasteBonus(id)} max ⚡`,
          onDismiss: () => {
            this.save.firstTastesPending = this.save.firstTastesPending.filter(food => food !== id);
            persistSave(this.save);
            done();
          },
        });
        return true;
      }, { key: `taste:${id}`, defer: true });
    }
  }

  _firstSaleStory() {
    if (!this.save.firstSalePending || this.save.storySeen?.['sale:first']) return;
    // A repeat offer remounts after its accept callback; wait for the gate tick.
    this._enqueueCeremony('story', (done) => {
      if (!this.save.firstSalePending || !this._storySplashOnce('sale:first', {
        art: 'first_sale', title: 'Fine wares',
        body: "The neighbours offer to buy your fine wares for some 'green'.", onDismiss: done,
      })) return false;
      delete this.save.firstSalePending;
      persistSave(this.save);
      return true;
    }, { key: 'sale:first', defer: true });
  }

  _lowHealthStory() {
    this._queueLowHealthStory();
    if (!this.save.healthLowPending || this.save.storySeen?.['health:low']) return;
    this._enqueueCeremony('story', (done) => {
      if (!this.save.healthLowPending || !(this.save.energy > 0) || this._passingOut) return false;
      if (!this._storySplashOnce('health:low', {
        art: 'health_low', title: 'Running low',
        body: 'Your hands tremble, and every step feels heavier. You need food or a place to rest.', onDismiss: done,
      })) return false;
      delete this.save.healthLowPending;
      persistSave(this.save);
      return true;
    }, { key: 'health:low' });
  }

  // Opens the next queued ceremony, else the next queued memory story, once
  // nothing else is up. Rides the modal-gate backstop's throttle in update().
  _drainBadgeStories() {
    if (this._drainCeremonies()) return;
    MemoryStory.drain(this);
    if (typeof CompassModules !== 'undefined') CompassModules.drain(this);
  }

  // THE STORY LEDGER. One story splash per key, ever: `save.storySeen` is
  // the set of first-time moments this save has already been shown (a first
  // delivery, a first shiny, a castle's claim), so a reload can never replay
  // one. Returns true when the splash opened just now.
  //
  // NEVER ON TOP OF ANOTHER MODAL. A first delivery can land while a shop
  // dialog is still up, so this waits for a clear screen (body.modal-open,
  // the same live signal _showTrailIntro waits on) and returns false WITHOUT
  // marking the key seen: the caller falls back to its plain flash, and the
  // next time the moment fires it asks again. Marking seen on a busy screen
  // would burn a first-time moment the player never got to see.
  _storySplashOnce(key, { art, title, body, okLabel, onDismiss } = {}) {
    const seen = this.save.storySeen = this.save.storySeen || {};
    if (seen[key]) return false;
    // _dialogOpen reads the DOM itself (two of the story moments - a first
    // delivery, a castle's claim - fire from inside the accept handler of the
    // modal they just closed, where the mirrored class still says busy).
    if (this._dialogOpen()) return false;
    seen[key] = 1;
    persistSave(this.save);
    this.showMessageModal({ title, body, art, okLabel, onDismiss });
    return true;
  }

  // THE REVIVAL STORYBOARD: three panels, read in order, the first time a
  // save is revived at Home (update()'s hard-mode lockout lift) — out cold,
  // found by villagers, back at Home. Once per save, in the story ledger
  // under 'revive'; a busy screen leaves it unmarked for the next revival,
  // the _storySplashOnce rule. It tells no numbers: the energy the revival
  // gave is the on-screen pop's (_splashEnergyGain), not the story's.
  // It tells of being carried HOME, so it waits for a revival the player is
  // really at Home for: the stick can walk the body into Home's ring while the
  // phone is elsewhere, so the GPS fix must be near Home too (HomeArea.isNear).
  // Without a fix (desktop, sandbox) the body's word is all there is. Left
  // unmarked, the next revival at Home asks again.
  _reviveStoryboard() {
    const seen = this.save.storySeen = this.save.storySeen || {};
    if (seen.revive) return;
    if (this._dialogOpen()) return;
    if (!this._gpsNearHome()) return;
    seen.revive = 1;
    persistSave(this.save);
    const PANELS = [
      { art: 'revive_fall',  title: 'Out cold', body: 'Your legs give out. You hit the ground, and everything goes dark.' },
      { art: 'revive_found', title: 'Found',    body: 'Villagers find you by lantern light. They lift you gently and carry you home.' },
      // The carer is the villager revive_wake draws; they say nothing, which
      // is the point. What the revival GAVE is the energy pop's to say.
      { art: 'revive_wake',  title: 'Home',     body: 'You wake under a rough blanket at Home. A farmhand nods goodbye.' },
    ];
    MemoryStory.showPages(this, PANELS, { kind: 'story' });   // One scrolling account, acknowledged together.
  }

  // FIRST-TOOL-ACTION stories: one splash per action, ever, keyed
  // 'tool:<action>' in the same story ledger as the other first-time
  // moments. Hooked where each action STARTS (the wheel spinning up, the
  // shot loosed, the watering landing) - a dry tap that never runs the
  // action tells no story, and a busy screen just asks again next time.
  _catchStory(creature) {
    if (creature.kind === 'chicken') {
      this._storySplashOnce('catch:chicken', {
        art: 'tool_catch_chicken', title: 'That chicken',
        body: '“You want to catch that chicken,” <em>beckons a voice inside you.</em>',
      });
      return;
    }
    this._toolActionStory('catch');
  }

  _toolActionStory(action) {
    const slot = { till: 'hoe', chop: 'axe', dig: 'pickaxe', water: 'watering_can',
      catch: 'net', sword: 'sword', staff: 'staff', shoot: 'bow' }[action];
    if (!slot || !(this.save.relics?.[slot]?.tier > 0)) return;
    const TOOL_STORIES = {
      till:  { art: 'tool_till',  title: 'First furrow',
               body: 'You pull the hoe through the dry ground, turning up dark, fresh soil.' },
      chop:  { art: 'tool_chop',  title: 'Timber!',
               body: 'Your axe bites into the trunk. Wood chips scatter at your feet.' },
      dig:   { art: 'tool_dig',   title: 'The pick bites',
               body: 'Your pick strikes with a sharp ring. A crack opens in the stone.' },
      water: { art: 'tool_water', title: 'A good soak',
               body: "You tip the can, soaking the soil around your seeds." },
      catch: { art: 'tool_catch', title: 'A careful sweep',
               body: 'You hold your breath and sweep the net through the air.' },
      sword: { art: 'tool_sword', title: 'Steel out',
               body: 'You plant your feet and swing your blade. The movement feels familiar.' },
      staff: { art: 'tool_staff', title: 'First spark',
               body: 'A spark gathers at the tip of your staff. You hold it steady as the light grows.' },
      shoot: { art: 'tool_shoot', title: 'Loose!',
               body: 'You draw the bow and release. The string snaps forward as your arrow flies.' },
    };
    const entry = TOOL_STORIES[action];
    if (entry) this._storySplashOnce('tool:' + action, entry);
  }

  // Completion-only: remember the equipment the job began with, even if
  // another reward changes the inventory while its wheel is running.
  // (BAREHAND_STORY_ASIDE closes both bodies — barehand_story.test.js.)
  _barehandWorkStory(tool, startingTier, isTree = false) {
    if ((this.depth ?? 0) > 0 || startingTier > 0 || !['axe', 'pickaxe', 'hoe'].includes(tool)) return;
    this._storySplashOnce('work:barehands', {
      art: isTree ? 'barehand_tree' : 'barehand_work',
      title: 'Without a tool',
      // Both end on the same aside (owner's copy, Oct 2026): the job got
      // done, and the hint that a tool is the easier way rides the joke.
      body: (isTree
        ? 'You fell the tree with your bare hands. Nearby survivors stare in disbelief.'
        : 'You finish the work with your bare hands before the others can fetch their tools. They stare in disbelief.')
        + BAREHAND_STORY_ASIDE,
    });
  }

  // Shiny-find fanfare — a richer cousin of flashJackpot in warm gold. Headline
  // banner + a money line + a memory line, with a star burst. Call AFTER the
  // loot/catch flash so it stacks above (depth 110). `title` is the headline —
  // the elite kill wears its own.
  flashShiny(money, isNew = true, title = SHINY_FIND_TITLE) {
    if (!this.add) return;
    // The FIRST shiny a save ever finds gets its story splash, ahead of the
    // fanfare toasts. A busy screen returns false unmarked (see the ledger),
    // so the next shiny asks again rather than burning the moment.
    // ONLY for a shiny: the same fanfare also crowns a first delivery to a
    // new house (🏠 NEW DOOR) and an elite kill, and a save whose first
    // fanfare was a delivery was told "A shiny find!" for it.
    if (title === SHINY_FIND_TITLE) this._storySplashOnce('shiny', {
      art: 'shiny_first',
      title: 'A shiny find!',
      body: 'The glow warms your fingertips. You almost remember holding someone’s hand.',
    });
    try {
      const banner = this._toast(title,
        { tier: 'fanfare', color: UI_GOLD_PALE, bg: '#7a5200' });
      this.tweens.add({ targets: banner, angle: 4, duration: 320, yoyo: true, repeat: 2, delay: 200, ease: 'Sine.InOut' });
      // Hangs BELOW the headline (originY 0) rather than above it, which is
      // the whole reason `sub` is its own tier.
      // `money` is what was actually banked alongside the fanfare; a caller
      // that banked none (an elite kill — its bounty lies on the ground as a
      // coin) passes 0 and the line claims only the memory.
      const subText = [money ? `+${money}` : '', isNew ? '🌟 +1 memory' : '']
        .filter(Boolean).join('   ');
      // Pinned 8px under the headline's FINAL y (the banner may have been
      // lifted clear of a loot pop — flashShiny is documented to fire after
      // one) and opted out of stacking, so the pair always reads as one unit
      // instead of the sub wandering off to find its own clear slot.
      if (subText) this._toast(subText, {
        tier: 'sub', color: UI_GOLD_DEEP, originY: 0,
        y: banner.y + 8, stack: false,
      });
      this._burstAt('shiny', banner.x, banner.y);
    } catch (_) {}
  }

  updateHUD() {
    if (typeof CompassModules !== 'undefined') CompassModules.sync(this);
    if (typeof CompassHUD !== 'undefined') CompassHUD.update(this);
    // Runs every frame, so every write in here is guarded on the value having
    // actually changed. Money and energy move a few times a minute at most,
    // but an unguarded textContent/style assignment still costs a style
    // invalidation on each of the ~60 frames a second in between.
    // The floor under the ☰ button (#depth-tag): "Depth N" underground, blank
    // at ground level (its CSS hides it when empty).
    this._paintIfChanged('_depthDOM', this.depth | 0, () => {
      const tag = document.getElementById('depth-tag');
      if (tag) tag.textContent = this.depth > 0 ? `Depth ${this.depth | 0}` : '';
    });
    // The compass reveals its money badge after the first earned-coin story.
    if (this.moneyEl) {
      const balance = this.save.money ?? 0;
      // Coins earned lift the chip and roll the number up to the new balance
      // (CompassHUD.moneyGain / coinRoll); the first paint and a spend paint
      // flat. _moneyShown is the last balance seen, _coinRoll the live climb.
      if (this._moneyShown != null && balance > this._moneyShown) CompassHUD.moneyGain(this, this._moneyShown, balance);
      else if (this._moneyShown != null && balance < this._moneyShown) this._coinRoll = null;
      this._moneyShown = balance;
      const roll = CompassHUD.coinRoll(this._coinRoll, Date.now());
      if (roll?.done) this._coinRoll = null;
      const money = `${roll ? roll.value : balance}`;
      this._paintIfChanged('_moneyDOM', money, () => {
        // The chip is a coin icon plus a bare number span (#money-num); the
        // icon is the symbol, so the number carries no `$`. Fall back to the
        // chip itself when the span is absent.
        const numEl = document.getElementById('money-num') || this.moneyEl;
        numEl.textContent = money;
      });
      // The chip now holds a real balance, so it can be shown. Until this
      // point body.booting keeps the whole top row off screen: the markup
      // ships "0" and "⚡100/100" as placeholder text, and on a fresh save the
      // scene does not exist for the whole opening story — so the first thing
      // a new player read was a money chip saying 0, which then became 50
      // the moment the world came up. (body.modal-open, which dims these two
      // for a dialog, cannot cover that stretch: it is toggled from the
      // scene's own update loop, and there is no scene yet.)
      if (document.body.classList.contains('booting')) document.body.classList.remove('booting');
    }
    this.updateEnergyDOM();
    this.updateMemoriesDOM();
    this.updateRoadChipDOM();
    this.updateBookChipDOM();
    this.updateRelicRow();
    // Debug HUD: only show when GPS is unavailable or unfixed — i.e. an
    // exception case (desktop/wasd, denied permission, still acquiring).
    const gpsLive = this.gpsAvailable && this.gpsM;
    if (gpsLive) {
      if (this._hudDOM !== '') { this._hudDOM = ''; this.hud.textContent = ''; }
      return;
    }
    // 'waiting for GPS…' is genuine live status and stays until a fix lands.
    // The no-GPS movement hint retires the moment the player moves by hand
    // (see _steerManual) — after that it is a permanent line of instructions
    // for something they have already done.
    const text = this.gpsAvailable ? 'waiting for GPS…'
      : (this._steeredManually ? '' : (typeof CompassModules !== 'undefined' && !CompassModules.isActive(this.save, 'joystick')
        ? 'no GPS — activate spirit walking' : 'no GPS — use the stick or WASD to move'));
    if (this._hudDOM !== text) { this._hudDOM = text; this.hud.textContent = text; }
  }

  // Always derive the cap from currently-equipped armor (rather than reading
  // a stale save.maxEnergy that may pre-date the latest armor change). All
  // energy reads/writes funnel through this so the UI and the writer agree.
  getMaxEnergy() {
    return Energy.maxEnergy(this.save);
  }

  // Hard mode's zero-energy lockout. Once the tank reads empty on hard, food
  // (eatSelected), campfire rest and offline/passive rest (applyOfflineRest)
  // all refuse — the ways back are reaching the trailer (the Home rest branch
  // in update(), a quarter bar), eating a Crow Feather or drinking a revival
  // potion (REVIVE_ITEM_FRAC) — never a free full tank. Easy mode has no floor:
  // this is always false there, so every existing recovery path is untouched.
  _zeroEnergyLocked() {
    return Difficulty.isHard() && (this.save.energy ?? 0) <= 0;
  }

  // Equip a bought/forged relic or armor piece into its slot. Armor also
  // recomputes max energy and grants the freshly-unlocked headroom (captured
  // BEFORE mutating armor so the bump is the delta, not the whole new max).
  _equipGear(kind, slot, tier) {
    const newArmor = kind === 'armor' && !this.save.armor?.[slot];
    Gear.equip(this.save, kind, slot, tier);
    if (newArmor && this.save.armor?.[slot]) this.selectInvCat('armour');
  }

  // Convert a wall-time gap (since the previous lastSeenAt) into energy and
  // restore it. Called from create() and the visibilitychange handler so the
  // same formula serves both "tab was closed" and "tab was backgrounded".
  applyOfflineRest(gapMs) {
    // Hard mode's zero-energy lockout: time away doesn't revive you either —
    // only the trailer or a Crow Feather does once the tank is empty.
    if (this._zeroEnergyLocked()) return;
    const gained = Energy.applyOfflineRest(this.save, gapMs);
    if (gained > 0 && this.updateEnergyDOM) this.updateEnergyDOM();
    if (gained > 0) this._splashEnergyGain(gained);
  }

  updateEnergyDOM() {
    this._stopDownedActions?.();
    this._queueLowHealthStory();
    // Element refs are looked up once and kept: the energy widget is static
    // markup in index.html and is never rebuilt. Re-query until found, so a
    // call that somehow lands before the DOM is parsed can't cache nulls.
    let els = this._energyEls;
    if (!els || !els.el) {
      els = this._energyEls = {
        el:    document.getElementById('energy'),
        label: document.getElementById('energy-label'),
      };
    }
    const el = els.el;
    if (!el) return;
    const cur = Math.max(0, this.save.energy ?? 0);
    const max = this.getMaxEnergy();
    // Skip DOM writes when current and maximum energy are unchanged.
    if (!this._paintIfChanged('_energyDOM', `${cur}|${max}`, () => {})) return;
    const pct = max > 0 ? cur / max : 0;
    // Green above 30%, gold above 10%, red when critically low.
    const color = pct > 0.30 ? UI_GREEN : (pct > 0.10 ? UI_GOLD : UI_DANGER_INK);
    el.style.borderColor = pct > 0.30 ? '#4a8c4a' : (pct > 0.10 ? '#8c7a2a' : '#a04040');
    const label = els.label;
    if (label) { label.style.color = color; label.textContent = `${cur} / ${max}`; }
    el.title = `Energy ${cur} of ${max}`;

  }

  // THE HUD PAINTERS run every frame: `paint` only when `key` differs from
  // the value `slot` remembers (money, energy, the three chips), so a frame
  // where nothing moved writes nothing to the DOM. True when it painted.
  _paintIfChanged(slot, key, paint) {
    if (this[slot] === key) return false;
    this[slot] = key;
    paint();
    return true;
  }

  // ── The memories chip ───────────────────────────────────────────────────
  // A third chip in the top row (#hud-row), beside the energy gauge: the gold
  // star, the memories RECOVERED ever (memoriesTotal), and a corner pip with
  // the UNSPENT count (memoriesUnspent, hidden at 0). Built here rather than
  // in index.html's markup, so its rule rides in with it (MEMORIES_CHIP_CSS);
  // the box is the row's shared chip box, restated, and it dims under
  // body.modal-open exactly like #energy / #money. Tapping it explains itself
  // (showMemoriesHelp) and never reaches the map.
  _buildMemoriesChip() {
    const el = this._buildHudChip({
      id: 'memories', label: 'Memories', css: MEMORIES_CHIP_CSS,
      fill: (el) => {
        const ico = document.createElement('img');
        ico.className = 'mem-ico compass-memory-star';
        ico.src = 'assets/ui/compass/memory-star.svg';
        ico.alt = '';
        const num = document.createElement('span');
        num.className = 'mem-num';
        num.textContent = '0';
        const pip = document.createElement('span');
        pip.className = 'mem-unspent';
        pip.style.display = 'none';
        el.append(ico, num, pip);
      },
      seat: (row, el) => {
        const energy = document.getElementById('energy');
        if (energy && energy.parentNode === row) row.insertBefore(el, energy);
        else row.prepend(el);
      },
      onTap: () => this.showMemoriesHelp(),
    });
    if (!el) return;
    this.memoriesEl = el;
    this._memoriesDOM = null;
    this.updateMemoriesDOM();
  }
  // ONE HUD CHIP (the memories, road and books chips of #hud-row): its rule
  // once (ensureStyle, `<id>-style`), the element once — `fill(el)` adds its
  // children, `seat(row, el)` places it in the row — the press swallowed so
  // no tap lands on the world under it, `onTap` on the click. Null when
  // there is no document or no row.
  _buildHudChip({ id, label, css, fill, seat, onTap }) {
    if (typeof document === 'undefined') return null;
    const row = document.getElementById('hud-row');
    if (!row) return null;
    ensureStyle(id + '-style', css);
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', label);
      fill(el);
      swallowTaps(el);
      el.addEventListener('click', (e) => { e.stopPropagation(); onTap(); });
      seat(row, el);
    }
    return el;
  }

  // Paints the chip from the two numbers. Called every frame from updateHUD
  // (guarded on the pair having moved) and at once by every writer.
  updateMemoriesDOM() {
    const el = this.memoriesEl;
    if (!el) return;
    const total = this.memoriesTotal(), unspent = this.memoriesUnspent();
    if (!this._paintIfChanged('_memoriesDOM', total + '|' + unspent, () => {})) return;
    const num = el.querySelector('.mem-num');
    if (num) num.textContent = String(total);
    const pip = el.querySelector('.mem-unspent');
    if (pip) {
      pip.textContent = String(unspent);
      pip.style.display = unspent > 0 ? '' : 'none';
    }
    el.title = `Memories: ${total} recovered, ${unspent} unspent`;
  }

  // ── The road chip ─────────────────────────────────────────────────────
  // Beside the memories chip: how far along the road-repair ladder the next
  // prize is. The numbers are Trail.rewardProgress over save.trail — the same pair
  // the on-street counter prints — so the chip and the counter can't disagree
  // (the Runner's shorter rungs come through save.playerClass, as everywhere).
  _buildRoadChip() {
    if (typeof Trail === 'undefined') return;
    const el = this._buildHudChip({
      id: 'roadchip', label: 'Road repair', css: ROAD_CHIP_CSS,
      // The road strip is the bar; the total restored sits small beneath it.
      fill: (el) => { el.innerHTML = ROAD_CHIP_SVG + '<span class="road-num">0km</span>'; },
      seat: (row, el) => {
        const mem = document.getElementById('memories');
        if (mem && mem.parentNode === row) mem.after(el);
        else row.append(el);
      },
      onTap: () => this._showRoadChipHelp(),
    });
    if (!el) return;
    this.roadChipEl = el;
    this._roadChipDOM = null;
    this.updateRoadChipDOM();
  }

  // The chip's numbers: { pos, target } toward the next road prize.
  roadChipProgress() {
    const st = this.save?.trail || { metres: 0, prizes: 0 };
    return Trail.rewardProgress(st.metres, st.prizes, this.save?.playerClass);
  }

  // Paints the chip. Every frame from updateHUD, guarded on the numbers.
  updateRoadChipDOM() {
    const el = this.roadChipEl;
    if (!el || typeof Trail === 'undefined') return;
    const p = this.roadChipProgress();
    const st = this.save?.trail || { metres: 0, prizes: 0 };
    const total = Trail.distanceLabel(Trail.restoredMetres(st, this.save?.playerClass));
    const pos = Math.floor(p.pos);
    if (!this._paintIfChanged('_roadChipDOM', pos + '|' + p.target + '|' + total, () => {})) return;
    // The bar is THIS rung: metres banked toward the next prize.
    const clip = el.querySelector('.road-clip');
    const frac = Math.min(1, Math.max(0, pos / Math.max(1, p.target)));
    if (clip) clip.setAttribute('width', (ROAD_CHIP_W * frac).toFixed(1));
    // The number is the whole walk: every metre restored, 2 significant
    // figures in km — TRUE metres (Trail.restoredMetres: a scenic path's
    // bonus shows in the prizes, never in the distance). The bar already shows the rung, and a full
    // "1200/2000m" pushed the top row into the ☰ button on a 375px phone.
    const num = el.querySelector('.road-num');
    if (num) num.textContent = total;
    el.title = `Road repair: ${total} fixed · ${pos} of ${p.target} m to the next prize`;
  }

  _showRoadChipHelp() {
    const p = this.roadChipProgress();
    // Metres to the next prize, and every metre restored so far (Trail.totalMetres).
    const toGoM = Math.max(0, Math.ceil(p.target - p.pos));   // metres, not a countdown
    const st = this.save?.trail || { metres: 0, prizes: 0 };
    const doneM = Trail.restoredMetres(st, this.save?.playerClass);
    this.showMessageModal({ kind: 'spirit', title: 'Distance', okLabel: 'Got it',
      source: document.getElementById('roadchip'),
      body: `${Trail.distanceLabel(doneM)} of roads restored. ${toGoM}m to your next treasure.\n\n`
        + 'Tap a damaged road and choose Yes to start repairs. Then walking along damaged roads repairs them and earns treasure. '
        + 'This counter records newly restored distance, not every step. '
        + 'Scenic paths boost treasure progress without inflating the distance.' });
  }

  // ── The books chip ────────────────────────────────────────────────────
  // After the road chip: how many pages of the Book's course this save has
  // read (play_tips.js bookPagesRead — the bookmark save.tipsRead, capped at
  // the course's length). A tap opens the list of them to read again.
  _buildBookChip() {
    if (typeof bookPagesRead !== 'function') return;
    const el = this._buildHudChip({
      id: 'bookchip', label: 'Books read', css: BOOK_CHIP_CSS,
      fill: (el) => {
        const ico = this.renderItemIcon('book', 18, 'block');
        ico.classList.add('book-ico');
        const num = document.createElement('span');
        num.className = 'book-num';
        num.textContent = '0';
        el.append(ico, num);
      },
      seat: (row, el) => {
        const road = document.getElementById('roadchip');
        if (road && road.parentNode === row) road.after(el);
        else row.append(el);
      },
      onTap: () => this._showBooksRead(),
    });
    if (!el) return;
    this.bookChipEl = el;
    this._bookChipDOM = null;
    this.updateBookChipDOM();
  }

  // Paints the chip. Every frame from updateHUD, guarded on the count.
  updateBookChipDOM() {
    const el = this.bookChipEl;
    if (!el || typeof bookPagesRead !== 'function') return;
    const n = bookPagesRead(this.save).length;
    if (!this._paintIfChanged('_bookChipDOM', n, () => {})) return;
    const num = el.querySelector('.book-num');
    if (num) num.textContent = String(n);
    el.title = `Books read: ${n} of ${PLAY_TIPS.length}`;
  }

  // THE SHELF OF PAGES READ: every page of the course this save has turned,
  // newest last, each a row that opens the page again (the same panel the
  // read showed — bookPageHTML on the parchment page, no title line) and
  // comes back to the list when that is tapped away. Rereading moves no
  // bookmark: save.tipsRead is the course's, not the shelf's.
  _showBooksRead() {
    if (typeof document === 'undefined' || typeof bookPagesRead !== 'function') return;
    const pages = bookPagesRead(this.save);
    if (!pages.length) {
      this.showMessageModal({ title: '', body: 'No pages read yet. Every Book you find turns one.', art: 'book_read' });
      return;
    }
    const { wrap, box, mount, mkBtn } = this.makeModalShell('books-modal',
      { zIndex: 60, kind: 'story', kindLabel: 'Books read', art: 'book_read', textAlign: 'left' });
    const list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin:4px 0 12px;';
    for (const page of pages) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'book-row';
      b.textContent = `${page + 1}. ${bookPageLabel(page)}`;
      b.style.cssText = 'text-align:left;padding:8px 10px;border-radius:6px;background:transparent;color:#eee;' +
        'border:1px solid #6b5a2c;font:600 13px var(--font-ui);cursor:pointer;';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        wrap.remove();
        this.showMessageModal({ title: '', body: bookPageHTML(page), bookPage: true, okLabel: 'Back to books',
          onDismiss: () => this._showBooksRead() });
      });
      list.appendChild(b);
    }
    box.appendChild(list);
    const close = mkBtn('Close');
    close.addEventListener('click', (e) => { e.stopPropagation(); wrap.remove(); });
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:center';
    row.appendChild(close);
    box.appendChild(row);
    mount();
  }

  // What the memories chip says when tapped.
  // Once the wizard has granted a calling, this is where the player can see
  // which one (Wizard.CLASSES row: its icon, name and blurb).
  // Has the player met the wizard? A restored house frozen as his tower, or a
  // purchase already made from him (an older save whose tower predates the
  // role-freezing). Until then no memory copy names him.
  _metWizard() {
    if (Object.values(this.save.restoredHouses || {}).includes('wizard')) return true;
    return typeof Wizard !== 'undefined' && Wizard.buys(this.save) > 0;
  }

  showMemoriesHelp() {
    const total = this.memoriesTotal(), unspent = this.memoriesUnspent();
    const key = typeof Wizard !== 'undefined' ? Wizard.playerClass(this.save) : null;
    const cls = key ? Wizard.CLASSES.find((c) => c.key === key) : null;
    this.showMessageModal({
      kind: 'spirit', source: document.getElementById('memories'),
      title: `${total} recovered · ${unspent} unspent`,
      body: MemoryStory.objective(this.save) || (cls ? `Your calling feels familiar: ${cls.icon} ${cls.name}. ${cls.blurb()}`
        : this._metWizard() ? 'The memories hum in your chest. At the Wizard Tower, someone knows how to answer.'
        : 'Each new discovery brings a flicker of recognition. Your old life is finding its way home.'),
      okLabel: 'Got it',
    });
  }

  // ── First-session objective chip ────────────────────────────────────────
  // Renders the active step of the starter ladder (quests.js STARTER_CHAIN)
  // into #objective. One step is shown at a time — the whole point is to
  // answer "what now?" with a single instruction, not a checklist. The chip
  // removes itself once the ladder is finished or the player dismisses it.
  updateObjectiveDOM() {
    const el = document.getElementById('objective');
    if (!el) return;
    if (typeof Quests === 'undefined' || Quests.starterHidden(this.save)) {
      el.style.display = 'none';
      return;
    }
    // With no map tiles loaded there is no road and no crate, so the ladder's
    // "supply crates line the road nearby" reads as a lie over an
    // empty green field. Hold the chip until at least one tile is ready; the
    // #banner is what's talking to the player in that state.
    if (this._tilesReady === 0) { el.style.display = 'none'; return; }
    // Held until the opening clears (_armStarterGuidance), then the hello.
    if (this._starterWaiting) { el.style.display = 'none'; return; }
    const hello = this._starterIntroLine;
    if (hello != null) {
      el.querySelector('.step').textContent  = '';
      el.querySelector('.title').textContent = '';
      el.querySelector('.body').textContent  = hello;
      this._objectiveStep = null;
      el.style.display = this._objectiveAcknowledgedIntro === hello ? 'none' : 'block';
      return;
    }
    const step = Quests.starterCurrent(this.save);
    if (!step || this._starterAwaitsOutside()) { el.style.display = 'none'; return; }
    const idx = Quests.starterStepIndex(this.save);
    el.querySelector('.step').textContent  = `${idx + 1}/${Quests.starterTotal()}`;
    el.querySelector('.title').textContent = step.title;
    el.querySelector('.body').textContent = step.event === 'restore'
      && Inventory.count(this.save, 'rubble') >= this._wreckRestoreCost(null).qty
      ? 'You have the rocks. Tap a ruined house to repair it while your crop grows.' : step.body;
    this._objectiveStep = step.id;
    el.style.display = this._objectiveAcknowledged === step.id ? 'none' : 'block';
  }

  acknowledgeObjective() {
    if (Date.now() < (this._objectiveCheeringUntil || 0)) return;
    if (this._starterIntroLine != null) this._objectiveAcknowledgedIntro = this._starterIntroLine;
    else this._objectiveAcknowledged = this._objectiveStep;
    this.updateObjectiveDOM();
  }

  // Step one waits for the door: while a new player is still inside Home the
  // supply-crate instruction and its arrow stay down, so the first thing the
  // Spirit points at is outside, where the doorstep crate is in view
  // (STARTER_DOORSTEP_CELLS). Latched in save.starter.wentOutside the first
  // time the feet are outside, so walking back in never hides it again.
  _starterAwaitsOutside() {
    const ss = this.save.starter;
    if (!ss || ss.wentOutside || !this.save.starterShopId || typeof this.homeInside !== 'function') return false;
    if (Quests.starterCurrent(this.save)?.event !== 'pickup') return false;
    if (this.homeInside()) return true;
    ss.wentOutside = true;
    persistSave(this.save);
    return false;
  }

  // Keep the Spirit quiet through the opening: wait until every boot overlay
  // and the how-to card are gone (index.html __introUp) and the first tile is
  // up, then STARTER_INTRO.revealMs more, then say hello and give the first step.
  _armStarterGuidance() {
    this._starterWaiting = true;
    this.updateObjectiveDOM();
    let clearAt = null;
    const poll = setInterval(() => {
      const now = performance.now();
      // No tiles yet means no bubble to speak in (updateObjectiveDOM).
      if (window.__introUp?.() || !(this._tilesReady > 0)) { clearAt = null; return; }
      if (clearAt == null) clearAt = now;
      if (now - clearAt < STARTER_INTRO.revealMs) return;
      clearInterval(poll);
      this._starterWaiting = false;
      this._playStarterIntro(Quests.starterHidden(this.save) ? [] : Quests.starterIntroLines(this.save));
    }, 250);
  }

  // One hello line per STARTER_INTRO.lineMs in the step bubble, then the
  // ladder's current instruction. Marked heard only once the last line has
  // shown, so a reload mid-hello replays it.
  _playStarterIntro(lines) {
    if (!lines.length) {
      if (this._starterIntroLine != null) { Quests.starterMarkIntroduced(this.save); persistSave(this.save); }
      this._starterIntroLine = null;
      this.updateObjectiveDOM();
      return;
    }
    this._starterIntroLine = lines[0];
    this.updateObjectiveDOM();
    setTimeout(() => this._playStarterIntro(lines.slice(1)), STARTER_INTRO.lineMs);
  }

  // Hide the tutorial for good (the skip action). The ladder keeps tracking quietly
  // underneath, so nothing downstream has to care that it was dismissed.
  dismissObjective() {
    if (typeof Quests === 'undefined') return;
    Quests.starterDismiss(this.save);
    persistSave(this.save);
    this.updateObjectiveDOM();
  }

  // The how-to card's answer: which game this save plays (difficulty.js).
  // Chosen ONCE — the card only asks while save.mode is unset — because the
  // two modes price the same haul differently and a switch mid-game would be
  // a free arbitrage. Everything the mode changes is read live through
  // Difficulty.get(); the only things done HERE are the ones that can't be
  // read at use time because they already happened at boot or tile build:
  // the starter ladder and the supply crates the starter
  // tile seated before the player answered.
  chooseMode(mode) {
    if (typeof Difficulty === 'undefined' || !Difficulty.isMode(mode)) return false;
    if (Difficulty.isMode(this.save.mode)) return false;   // already answered — the card never re-asks
    const prof = Difficulty.PROFILES[mode];
    this.save.mode = mode;
    Difficulty.setMode(mode);
    if (!prof.tutorial && typeof Quests !== 'undefined') {
      // Finished, not dismissed: a dismissed ladder keeps tracking and paying
      // its step rewards underneath (questEvent), and "no tutorial" means no
      // tutorial money either. This also retires the arrow, the starter plot
      // carve and the home provisioning, which all gate on starterHidden.
      Quests.starterSkipAll(this.save);
      this._starterGoalMemo = null;
    }
    if (!prof.starterCrates) {
      // The starter tile built (and seated its crates) before the card could
      // ask. Sweep every cached tile now; _placeStarterTrail's call sites
      // strip any tile built from here on.
      WorldGen.tileCache?.forEach?.((entry) => this._stripStarterCrates(entry));
    }
    // Same race for the doorstep greeter: a save reads as EASY until the card
    // is answered, so a starter tile built first is standing a chicken there.
    // _placeHomeGreeter swaps a wrong-kind greeter for this mode's own.
    const home = this._starterTileEntry();
    if (home) this._placeHomeGreeter(home.entry, home.tx, home.ty);
    // And the same race for the TRAPS, which is the one the player notices:
    // trapCountMul is 10x on easy against 25x on hard, so a starter tile laid
    // before the card was answered carries under half of hard mode's verge on
    // the one tile a new hard save spends its first minutes walking over. Re-lay every cached surface tile
    // at the density the answer just chose.
    this._relayTrapsForMode();
    persistSave(this.save);
    this.updateObjectiveDOM();
    this.buildInventoryDOM();
    if (this.updateHUD) this.updateHUD();
    return true;
  }
  // ── The trap density race ──────────────────────────────────────────────────
  // Re-lay the roadside traps on every cached SURFACE tile at the active mode's
  // density. The card is answered after boot, so tiles built first were laid at
  // the default-easy rate; this is the trap half of the same repair the crates
  // and the greeter above get.
  //
  // Safe to re-run because a trap is GENERATED, NEVER STORED (CLAUDE.md): the
  // placement is a pure function of (tx, ty) and the count, and the only thing
  // on disk is `save.sprungTraps`. It goes through the tile's OWN `_spawnOpts`
  // — the shared object spawnInTile handed every other spawner — so the road
  // rule stays the one in WorldGen.isSpawnCell rather than a copy of it.
  //
  // Surface only, and only tiles that have already spawned: cave traps are
  // flat-scaled by Traps.DUNGEON_DENSITY_MUL regardless of mode, so there is
  // nothing down there for a mode answer to change, and WorldGen.tileCache is
  // repointed at the current depth.
  //
  // A trap the player has ALREADY SPRUNG is carried across. The new roll draws
  // a different rng sequence (the reservoir size moves with the count), so it
  // need not land on the old cells — and a trap that has bitten you is one you
  // can see, which must not blink out from under you.
  _relayTrapsForMode() {
    if (typeof Traps === 'undefined' || window.__TEST_MODE) return;
    if ((this.depth || 0) !== 0) return;
    const mul = Difficulty.get().trapCountMul;
    const sprung = setOf(this.save.sprungTraps);
    WorldGen.tileCache?.forEach?.((entry, key) => {
      if (!entry || !entry.grid || !entry.roadClass || !entry._spawned) return;
      if (!entry._spawnOpts) return;
      const [, sx, sy] = String(key).split('/');
      const tx = Number(sx), ty = Number(sy);
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;
      const N = entry.cellsPerEdge;
      // Off the GENERATED grid, like the spawn pass's own roll — the live one
      // carries this player's edits (spawnInTile's genGrid note).
      const genGrid = entry.baseGrid || entry.grid;
      const laid = Traps.spawnSurface(genGrid, entry.roadClass, N, N, tx, ty,
        this.tileEdgeM, entry._ambientSpawnOpts || entry._spawnOpts, mul, entry.zone && entry.zone.under, entry);
      // Keep authored zone/street traps and already-discovered traps, one per cell.
      const cells = new Set(laid.map((t) => t._iy * N + t._ix));
      for (const t of (entry.traps || [])) {
        if ((!t.zoneVariant && !t._street && !sprung.has(t.id)) || cells.has(t._iy * N + t._ix)) continue;
        laid.push(t);
        cells.add(t._iy * N + t._ix);
      }
      entry.traps = laid;
      // …and the same per-player cull the spawn pass ends on.
      this._cullOffLiveGround(entry, tx, ty, N, this.tileEdgeM / N, genGrid,
        entry.genObjects || entry.objects || [], null);
      HomeVariant.apply(this, entry, tx, ty);
    });
  }

  // The cached tile entry holding the frozen starter anchor, with its tile
  // coords — or null when the anchor hasn't resolved, the tile isn't cached,
  // or we're underground (tileCache is repointed down there). Three passes
  // need "the starter tile, right now" — the crate strip, the greeter, and the
  // retro-place when the anchor freezes late — and asking three different ways
  // is how one of them ends up looking at a tile the others don't.
  //
  // Reads only the FROZEN anchor, never _starterTrailAnchor(): that getter
  // freezes one as a side effect when the origin looks trustworthy, and its
  // callers are all points where a tile is being built (so a GPS fix has
  // landed). chooseMode is not — the card can be answered at boot, before the
  // first fix, and freezing there would pin home to the default projection
  // origin while the player is actually somewhere else. With no anchor yet
  // there is simply nothing cached to act on, and spawnInTile does the work
  // when the real starter tile builds.
  _starterTileEntry() {
    if ((this.depth || 0) !== 0) return null;
    const anchor = this.save.starterCratesAt;
    if (!anchor || !Number.isFinite(anchor.x)) return null;
    const tx = Math.floor(anchor.x / this.tileEdgeM);
    const ty = Math.floor(anchor.y / this.tileEdgeM);
    const entry = WorldGen.tileCache?.get?.(WorldGen.tileKey(tx, ty));
    if (!entry || (entry.status && entry.status !== 'ready') || !entry.grid) return null;
    return { entry, tx, ty };
  }

  // Starter-area setup — see Starter.placeHomeGreeter (src/starter.js).
  _placeHomeGreeter(entry, tx, ty) { return Starter.placeHomeGreeter(this, entry, tx, ty); }
  _placeSafeAreaWarden(entry, tx, ty) { return Starter.placeSafeAreaWarden(this, entry, tx, ty); }
  _seatStoryNeighbours() { return Starter.seatStoryNeighbours(this); }

  // Starter-area setup — see Starter.stripStarterCrates (src/starter.js).
  _stripStarterCrates(entry) { return Starter.stripStarterCrates(this, entry); }

  // Report a gameplay event to the starter ladder. Called from the site that
  // performs the action (open a crate, till, plant, restore, harvest, sell);
  // no-ops unless that event is exactly what the current step is waiting for,
  // so the call sites can fire unconditionally and stay ignorant of the chain.
  questEvent(event) {
    if (typeof Quests === 'undefined') return;
    // Each active castle quest receives matching actions after its first
    // conversation. The starter tutorial independently reads the same events.
    if (Quests.onEvent(this.save, event)) persistSave(this.save);
    const done = Quests.onStarterEvent(this.save, event);
    // Facts completed ahead of the current lesson must survive a reload too.
    persistSave(this.save);
    if (!done) return;
    // Tutorial progress is guidance, not an extra source of coins.
    this.buildInventoryDOM();
    this._celebrateStarterStep(done);
  }

  // Queue the Spirit's acknowledgement behind any loot or restoration dialog.
  // The same on-map bubble then advances to the next instruction.
  _celebrateStarterStep(done) {
    this._enqueueCeremony('cheer', (finish) => {
      // Only the LAST one gets the full ceremony: two cheers racing for the
      // same chip means the first is overwritten mid-hold anyway, and
      // stacking their toasts on one frame just makes an unreadable pile.
      // The rest are already banked; the chip resync at the end of the play
      // shows where the ladder actually stands.
      if (this._pendingStarterCheers.length) return false;
      this._starterCheerBehindDialog = false;
      try { this._playStarterCheer(done); }
      catch (e) { this._reportLoopError?.(e); }
      finish();   // a toast and a chip hold, not a dialog: the queue moves on
      return true;
    }, { defer: true });
  }
  // The cheers still waiting (modal_shell.js's gate sync reads this to mark
  // a cheer that waited out a dialog `quiet`), and the gate's flush.
  get _pendingStarterCheers() { return (this._ceremonies || []).filter((c) => c.kind === 'cheer'); }
  _flushStarterCheers() { this._drainCeremonies(); }

  // Acknowledge completion where the Spirit was already speaking.
  _playStarterCheer(done) {
    // The Spirit acknowledges progress in the same bubble, without a second toast.
    // Hold the COMPLETED step on screen in green for a beat before swapping in
    // the next one, so finishing something is legible instead of an instant
    // relabel. The held text is written from `done` rather than left as
    // whatever the chip happened to show, so two completions in quick
    // succession each get their own flash instead of re-freezing a stale one.
    const el = document.getElementById('objective');
    // No chip on screen (dismissed, or not built yet) — just resync and go.
    if (!el || el.style.display === 'none') { this.updateObjectiveDOM(); return; }
    el.classList.add('done');
    this._objectiveCheeringUntil = Date.now() + 1400;
    el.querySelector('.step').textContent  = '✓';
    el.querySelector('.title').textContent = done.title;
    el.querySelector('.body').textContent = done.completion || 'Well done. Let’s keep going.';
    if (this._objectiveTimer) clearTimeout(this._objectiveTimer);
    this._objectiveTimer = setTimeout(() => {
      el.classList.remove('done');
      this.updateObjectiveDOM();
    }, 1400);
  }

  // Spend energy if the player has enough, returning true on success.
  // Callers (interact.js handlers) refuse the action when this returns false.
  // `cell` ({ ix, iy }, absolute) is the cell the price is shown on; without
  // it the cell under the tap (sx, sy) is used — every interact.js handler
  // hands the tap through, so a till pops its "−N⚡" on the plot it tilled. A
  // spend with neither (the staff's per-bolt cost) is silent, exactly as its
  // "too tired" is: an auto-firing weapon must not spam the map.
  spendEnergy(cost, sx, sy, cell = null) {
    if (cost <= 0) return true;
    // Interactions hand through a tap/cell; silent weapon drains do not. Only
    // the former are work and receive the hot-weather multiplier.
    const work = sx != null || sy != null || cell != null;
    const charged = work && typeof Weather !== 'undefined' ? Weather.workCost(this, cost) : cost;
    if (charged > cost) Weather.showHeatFeedback(this, sx, sy);
    const r = Energy.spend(this.save, charged);
    if (!r.ok) {
      if (sx != null && sy != null) this.flash(TOO_TIRED_MSG, sx, sy);
      return false;
    }
    const at = cell || this._cellAtScreen(sx, sy);
    if (at && r.spent > 0) this._popEnergy(-r.spent, at);
    // A spend is work: Home's rest (and a campfire's) stays paused for
    // REST_SETTLE_S after it, so the price just paid isn't handed straight
    // back by the ring the player is standing in. See REST_SETTLE_S.
    if (r.spent > 0) this._holdRest();
    this._warnIfTiring(r.before, sx, sy);
    this.updateEnergyDOM();
    return true;
  }

  // Push the passive rests' resume time out to REST_SETTLE_S from `now`. The
  // one place the hold is written: update() calls it every frame a work
  // wheel is up, spendEnergy on every successful spend.
  _holdRest(now = performance.now()) {
    this._restHoldUntil = now + REST_SETTLE_S * 1000;
  }

  // Flash a "getting tired" warning the first time a drain crosses below 30%
  // energy, so running down toward 0 (where you can't reach at all) isn't a
  // silent surprise. `before` is the energy reading just before the drain;
  // sx/sy are optional and default to the player's body.
  _warnIfTiring(before, sx, sy) {
    // Energy.crossedTired owns the reach-potion guard + 30%-threshold math; this
    // wrapper only fires the flash.
    if (!Energy.crossedTired(this.save, before)) return;
    if (sx != null && sy != null) this.flash('Getting tired…', sx, sy, UI_DANGER_INK);
    else this.flashAtPlayer('Getting tired…', UI_DANGER_INK);
  }

  // A wreck the player has not restored yet — see Houses.isHouseWreck.
  _isHouseWreck(house) { return Houses.isHouseWreck(this.save, house); }

  // Restoration cost — see Houses.wreckRestoreCost.
  _wreckRestoreCost(house) { return Houses.wreckRestoreCost(this.save, house); }

  presentWreckRestoreModal(sx, sy, house) {
    // WHAT THE WRECK BECOMES IS THE PLAYER'S PICK, IN TWO STEPS (owner, Oct
    // 2026): first the BUILDING TYPE, then — for a ranked type with more than
    // one rank open — the RANK. The types are Houses.buildTypes: the whole
    // catalogue (Houses.buildOptions, one owning table unlocked by how many
    // wrecks already stand) grouped by type in table order — the House, the
    // wizard's tower while its story offers it, the smithy, each shop line,
    // the trader, the turret, the one-off shops. Nothing rotates: every type
    // the catalogue unlocks is on the screen, and any number of a type may
    // stand (a second wooden smithy is just another pick). A House, an
    // unranked card or a type with a single rank open restores straight off
    // the type screen. Each card is named the way its sign will be
    // (Shops.roleLabel — a Shop card for its line); a rank card wears its
    // badge. restoreAs re-checks the catalogue at accept.
    const siteOffer = Houses.wreckOffer(this.save, house);
    // A SHINING WRECK (Houses.wreckOffer, Render.buildingShines) says so on
    // both screens, and the Restored! card names what it delivered (`done`).
    const siteBlurb = siteOffer
      ? `<span style="color:${UI_GOLD}">✨ This wreck shines.</span> ${siteOffer.blurb}` : null;
    const options = Houses.buildOptions(this.save, house);
    const types = Houses.buildTypes(this.save, house);
    const typeByKey = (key) => types.find((t) => t.key === key) || null;
    const soleRank = (t) => (t && t.ranks.length === 1) ? t.ranks[0] : null;
    const order = Houses.restoredCount(this.save);
    // EACH CARD HAS ITS OWN PRICE (Houses.buildCost — the House ladder, a
    // shop's stone / ore / gem per tier, the turret's flat five): a type card
    // quotes its sole rank's price, or waits for the rank screen; a rank card
    // its own. The charge at accept is the picked rank's.
    const costFor = (row) => Houses.buildCost(this.save, house, row, order);
    const costLine = (c) => {
      const it = ITEM_BY_ID[c.id];
      return `${c.qty}× ${this.iconSpanHTML(c.id)} ${it?.name || c.id}`;
    };
    const affords = (c) => Inventory.ownedCount(this.save, c.id) >= c.qty;
    // A Shop card is named for the line it would open (its variant's theme).
    const labelFor = (row, theme) => row.name
      || Shops.roleLabel(row.role, row.role === 'shop' ? (row.theme || theme) : null) || 'House';
    const iconFor = (row) => {
      const texKey = Render.houseTextureKey(row.role, house, this);
      const frame = Render.houseTextureFrame(row.role, house, this, row.solo || row.theme) ?? 0;
      return this.worldIconHTML(texKey, 30, frame);
    };
    const hasHammer = Inventory.count(this.save, Houses.HAMMER_ID) > 0;
    // THE HAMMER BUTTON, one shape on both screens: a secondary that acts on
    // the selected card (`withChoice`), greyed where the hammer takes no
    // effect (Houses.hammerTakes). `rowFor` resolves a card's key to the rank
    // the hammer would shine — a type card's first rank, a rank card's own —
    // and `onClick` is what the press does with the key.
    const hammerSecondary = (rowFor, onClick) => hasHammer
      ? { label: `${this.iconSpanHTML(Houses.HAMMER_ID)} Hammer`, withChoice: true,
          takes: (key) => Houses.hammerTakes(rowFor(key)), onClick }
      : undefined;
    // STEP ONE — THE TYPE. Offer availability, not affordability, decides
    // what is listed; a card the player cannot pay for shows its price in
    // red. Tapping a multi-rank type opens its rank screen. Accept restores
    // a sole-rank type on the spot and opens the rank
    // screen for the rest (its button says which); the Hammer does the same,
    // restoring shiny or carrying on to the rank screen. `choice` is the
    // type the player came Back from, kept selected.
    const showTypes = (choice = null) => this.showOfferModal({
      kind: 'build',
      title: 'Building type',
      blurb: siteBlurb || undefined,
      choices: types.map((t) => {
        const row = t.ranks[0], sole = soleRank(t);
        const c = sole ? costFor(sole) : null;
        const isNew = t.ranks.some((r) => Houses.isNewPick(this.save, r));
        const line = sole ? costLine(c) : '';
        return {
          key: t.key,
          acceptLabel: sole ? 'Restore' : 'Choose rank',
          onSelect: sole ? undefined : () => showTiers(t.key),
          // Name, NEW, then the price: compact, so the cards and the Restore
          // row fit the dialog without a scroll.
          label: labelFor(row, null)
            + (isNew ? `<div style="line-height:1.15;margin-top:2px">${newBadgeHTML(8)}</div>` : '')
            + (sole ? `<div style="margin-top:3px;font-size:11px">${line}</div>` : ''),
          iconHTML: iconFor(row),
          cost: line,
          canAfford: sole ? affords(c) : true,
          suggested: t.ranks.some((r) => r.suggested?.(this.save)),
        };
      }),
      choice,
      pickHint: 'Pick a building',
      canAfford: true,
      acceptLabel: 'Restore',
      cancelLabel: 'Later',
      secondary: hammerSecondary((key) => typeByKey(key)?.ranks[0],
        (key) => { const r = soleRank(typeByKey(key)); if (r) restore(r.key, true); else showTiers(key); }),
      onAccept: (key) => { const r = soleRank(typeByKey(key)); if (r) restore(r.key, false); else showTiers(key); },
    });
    // STEP TWO — THE RANK, one card per rank the ladder has opened for this
    // type (Shops.tierCap by memories; a shop line's own ceiling), each with
    // its badge and its own price. Back returns to the type screen with the
    // type still selected.
    const showTiers = (typeKey) => {
      const t = typeByKey(typeKey);
      if (!t) return;
      const hammer = ITEM_BY_ID[Houses.HAMMER_ID];
      this.showOfferModal({
        kind: 'build',
        title: 'Rank',
        get: labelFor(t.ranks[0], null),
        choices: t.ranks.map((row) => {
          const c = costFor(row);
          return {
            key: row.key,
            label: `<div style="line-height:1.15">${tierBadgeHTML(row.tier, 11, 5)}`
              + `${Houses.isNewPick(this.save, row) ? newBadgeHTML(8) : ''}</div>`
              + `<div style="margin-top:3px;font-size:11px">${costLine(c)}</div>`,
            iconHTML: iconFor(row),
            cost: costLine(c),
            canAfford: affords(c),
            // The guidance outline rides the rank card too (the T1 smithy
            // while the lane has none): the type card only summed it.
            suggested: row.suggested?.(this.save),
          };
        }),
        pickHint: 'Pick a rank',
        canAfford: true,
        acceptLabel: 'Restore',
        cancelLabel: 'Back',
        onCancel: () => showTypes(typeKey),
        blurb: [siteBlurb, hasHammer
          ? `${this.iconSpanHTML(Houses.HAMMER_ID)} With the ${hammer?.name || 'Magic Hammer'} it gleams: folk deal kindly, archers strike hard.`
          : null].filter(Boolean).join('<br>') || undefined,
        secondary: hammerSecondary((key) => options.find((r) => r.key === key), (key) => restore(key, true)),
        onAccept: (key) => restore(key, false),
      });
    };
    const restore = (key, hammer, ready = false) => {
      if (!ready && this._wreckRepair) return;
      const picked = options.find((r) => r.key === key);
      const cost = picked ? costFor(picked) : null;
      const item = cost && ITEM_BY_ID[cost.id];
      if (!cost || Inventory.ownedCount(this.save, cost.id) < cost.qty) {
        if (cost) this.flash(`need ${cost.qty} ${item?.name || cost.id}`, sx, sy);
        return;
      }
      // Revalidate and charge only after the work finishes; interruption costs nothing.
      if (!ready) {
        this._afterWreckGather(() => restore(key, hammer, true), house);
        return;
      }
      if (hammer && (Inventory.count(this.save, Houses.HAMMER_ID) < 1 || !Houses.hammerTakes(picked))) hammer = false;
      // Freeze the pick onto the house (the role string, never a bare
      // `true`) and stamp what it owns — the first smithy, the Book Shop,
      // a wizard tower, a shop's line, the hammer's shine. A card no longer
      // on offer (a stale modal) is refused before anything is charged.
      const row = Houses.restoreAs(this.save, house, key, { hammer });
      if (!row) { this.flash('No longer on offer.', sx, sy); return; }
      Inventory.remove(this.save, cost.id, cost.qty);
      if (hammer) Inventory.remove(this.save, Houses.HAMMER_ID, 1);
      this._clampSelSlot();
      const order = Houses.restoredCount(this.save) - 1;   // this restore's 0-based index
      if (row.role === 'wizard') NPC.restoreShrine(this, house);
      persistSave(this.save);
      const bg = this._houseBlastGeometry(house);
      this.buildInventoryDOM();
      if (siteOffer?.reward) this.flashLoot(`+${siteOffer.reward} contract`, UI_GOLD, 1.25, null, this.coinIconEl?.());
      this.questEvent('restore');
      // The finished building and its celebratory pop appear together.
      this._blastAt(bg.x, bg.y, {
        radiusCells: bg.radiusCells, ringPx: bg.ringPx,
        chips: 'timber', sparks: 'greenspark',
      });
      if (this.showChestRewardModal) {
        // Name the building, describe what it does, show its painting, and
        // let showChestRewardModal's sparkle burst supply the fanfare. The
        // name is the sign's (Shops.roleLabel — a shop is named for the
        // line it now sells, shopLine), the blurb and art the row's.
        const theme = row.role === 'shop' ? this.shopLine(house).theme : null;
        const name = labelFor(row, theme);
        const tier = Shops.shopTier(this.save, house, row.role) || 0;
        const blurb = row.key === 'shop' ? row.blurb + (Shops.THEME_BLURB[theme] || 'You look over the freshly stocked counter.') : row.blurb;
        this.showChestRewardModal({
          kind: 'build',
          // The banner carries the picture - one art piece per card
          // (restore_house / restore_blacksmith / …), so the card shows
          // the story of the restore.
          iconHTML: '',
          art: row.art,
          header: 'Restored!',
          name: `You restored a ${hammer || siteOffer ? 'shiny ' : ''}${name}`,
          tier,
          sub: (hammer ? 'The walls gleam under the hammer’s work. ' : '')
            + (siteOffer?.done ? `<span style="color:${UI_GOLD}">✨ ${siteOffer.done}</span> ` : '')
            + (order === 0 ? "The family stares at the repaired building, amazed. How did you finish so quickly?" : blurb),
          color: UI_GREEN, accent: UI_GREEN,
          onDismiss: row.role === 'wizard'
            ? () => MemoryStory.visitWizard(this, () => {}, house) : undefined,
        });
      } else {
        this.flashLoot('🛠 restored', UI_GREEN, 1.25);
      }
    };
    showTypes();
  }


  // Wood this fort demands to unseal — see Houses.fortUnlockCost / FORT_UNLOCK_WOOD*.
  _fortUnlockCost() { return Houses.fortUnlockCost(this.save); }

  // True iff `house` is a castle still sealed — see Houses.isBuildingSealed.
  _isBuildingSealed(house) { return Houses.isBuildingSealed(this.save, house); }

  // The sealed castle gate offers its permanent quest or names its guards.
  presentSealedBuildingModal(sx, sy, house) {
    this.showQuestBoard(sx, sy, house);
  }

  // WHICH CASTLE this is — see Houses.castleKey.
  _castleKey(house) { return Houses.castleKey(house); }

  // IS THE BUILDING UNDER THIS CELL THE PLAYER'S? — see Houses.isClaimedKey.
  isClaimedKey(key) { return Houses.isClaimedKey(this.save, key); }

  isCastleClaimed(house) { return Houses.isCastleClaimed(this.save, house); }

  _claimCastle(house) { return Houses.claimCastle(this.save, house); }

  // Once-per-castle-per-twelve-hours gate — see Houses.castleServiceUsed.
  _castleServiceUsed(house) { return Houses.castleServiceUsed(this.save, house); }
  _castleServiceWaitMs(house) { return Houses.castleServiceWaitMs(this.save, house); }
  _markCastleServiceUsed(house) { return Houses.markCastleServiceUsed(this.save, house); }

  // Simple yes/no DOM modal. Dismissible. Renders over #game so it scales with the viewport.
  // Inline HTML <span> showing the same Crops.png / Spring Crops.png cell the
  // inventory bar uses. Returns '' if the item has no sprite (fall back to text).
  // Canonical icon renderer — single source of truth used by BOTH inventory
  // slots and modal cost text. Resolves an itemId to a styled <span>:
  //   1. ITEM_DATA_URLS cache  (longgrass / chicken / cow / flowers — map-sprite snapshots)
  //   2. inventoryIconSource() (Crops.png / Spring Crops.png lookup)
  //   3. fallback to the item.icon emoji
  // `style` ('inline' or 'block') controls vertical-align + display so the
  // same function works inside text (modal cost) and as a standalone tile
  // (inventory slot). Returns either an HTMLElement (style='block') or an
  // HTML string (style='inline') — the caller picks based on context.
  // A creature with no item row (a caught ENEMY) gets its icon baked once,
  // lazily, off the sheet the map draws it from: its down-facing idle frame.
  _bakeCreatureIcon(kind) {
    const art = SpriteLayout.creatureArt(kind);
    if (!art || !art.fw || !this.textures?.exists(art.sheet)) return;
    const src = this.textures.get(art.sheet).getSourceImage();
    const frame = art.directions?.down?.idle?.[0] ?? 0, cols = Math.max(1, Math.floor(src.width / art.fw));
    const c = document.createElement('canvas');
    c.width = art.fw; c.height = art.fh;
    c.getContext('2d').drawImage(src, (frame % cols) * art.fw, Math.floor(frame / cols) * art.fh, art.fw, art.fh, 0, 0, art.fw, art.fh);
    (window.ITEM_DATA_URLS ||= {})[kind] = c.toDataURL();
  }
  renderItemIcon(itemId, sizePx, style = 'inline') {
    const item = ITEM_BY_ID[itemId];
    if (!item && !window.ITEM_DATA_URLS?.[itemId]) this._bakeCreatureIcon(itemId);
    // Shiny variants (shiny_chicken, …) have no sprite of their own — they
    // reuse the base animal's icon, recoloured with the warm filter applied
    // below. Fall back to `item.base` only when there's no dedicated bake.
    const hasOwnBake = !!(window.ITEM_DATA_URLS && window.ITEM_DATA_URLS[itemId]);
    const iconId = (item && item.base && !hasOwnBake) ? item.base : itemId;
    const dataUrl = window.ITEM_DATA_URLS && window.ITEM_DATA_URLS[iconId];
    const src = (typeof inventoryIconSource === 'function') ? inventoryIconSource(iconId) : null;
    // Large dialog portraits share the item identity, including tints and badges.
    const detailed = sizePx >= 48 && typeof DialogItemArt !== 'undefined'
      && DialogItemArt.entries[itemId];
    const base = `width:${sizePx}px;height:${sizePx}px;image-rendering:pixelated;`
      + (style === 'inline' ? 'display:inline-block;vertical-align:middle;' : 'display:inline-block;');
    let css = null;
    // Network-fetched sheet URL backing this icon, if any — a data-URL bake
    // paints instantly, but a sheet PNG that isn't in the browser cache yet
    // leaves the span BLANK for however long the fetch takes (seconds on a
    // slow line — most visible as an empty hole in the treasure ceremony).
    // IconNet turns that hole into a pulsing placeholder plate; see below.
    let netUrl = null;
    if (detailed) {
      const scale = sizePx / DialogItemArt.cell;
      css = base + `background-image:url('${detailed.sheet}');`
        + `background-size:${DialogItemArt.size * scale}px ${DialogItemArt.size * scale}px;`
        + `background-position:-${detailed.frame % DialogItemArt.columns * sizePx}px -${Math.floor(detailed.frame / DialogItemArt.columns) * sizePx}px;`;
      if (!IconNet.ready(detailed.sheet)) netUrl = detailed.sheet;
    } else if (dataUrl) {
      css = base + `background-image:url('${dataUrl}');background-size:${sizePx}px ${sizePx}px;`;
    } else if (src) {
      // Sheet table — ICON_SHEETS, module scope above the class: shared with
      // IconNet's prewarmer, and not rebuilt on every icon render.
      const sheet = ICON_SHEETS[src.sheet] || ICON_SHEETS.crops;
      const rect = sheet.frames?.[src.frame];
      const sourceX = rect?.x ?? (src.frame % sheet.cols) * 16;
      const sourceY = rect?.y ?? Math.floor(src.frame / sheet.cols) * 16;
      const scale = sizePx / 16;
      const image = domIconSheet(sheet.url, sheet.srcW, sheet.srcH);
      css = base + `background-image:url('${image.url}');`
        + `background-size:${image.width * scale}px ${image.height * scale}px;`
        + `background-position:-${(image.x + sourceX) * scale}px -${(image.y + sourceY) * scale}px;`;
      if (!IconNet.ready(image.url)) netUrl = image.url;
    }
    if (css && src?.filter) css += `filter:${src.filter};`;
    // Shiny variants tint the base sprite warm-gold with a sheen.
    if (css && item && item.shiny) {
      css += 'filter:sepia(1) saturate(3.2) hue-rotate(-18deg) brightness(1.08)'
        + ` drop-shadow(0 0 ${Math.max(1, Math.round(sizePx * 0.06))}px #ffd23a);`;
    }
    const badgeId = detailed && typeof iconBadgeItem === 'function' && iconBadgeItem(itemId);
    // No backing box: the yield is drawn at 0.6 of the icon with a one-pixel
    // dark rim (as in the baked 32px badge) so it reads against the base art.
    let badgeHTML = '';
    if (badgeId) {
      const badgePx = Math.round(sizePx * 0.6);
      const rim = 'filter:drop-shadow(1px 0 #1a1210) drop-shadow(-1px 0 #1a1210) drop-shadow(0 1px #1a1210) drop-shadow(0 -1px #1a1210);';
      const painted = typeof DialogItemArt !== 'undefined' && DialogItemArt.entries[badgeId];
      if (painted) {
        const url = DialogBadgeArt.url(painted);
        badgeHTML = `<span data-badge-art="${painted.sheet}#${painted.frame}" style="position:absolute;right:0;bottom:0;`
          + `width:${badgePx}px;height:${badgePx}px;background-size:100% 100%;${rim}`
          + (url ? `background-image:url('${url}');` : '') + '"></span>';
      } else {
        badgeHTML = `<span style="position:absolute;right:0;bottom:0;line-height:0;${rim}">`
          + `${this.renderItemIcon(badgeId, badgePx, 'inline')}</span>`;
      }
    }
    if (badgeHTML) css += 'position:relative;';
    if (style === 'block') {
      const el = document.createElement('span');
      if (css) {
        el.style.cssText = css;
        if (badgeHTML) el.innerHTML = badgeHTML;
        if (netUrl) {
          el.className = 'px-icon icon-loading';
          el.dataset.iconsrc = netUrl;
        }
      } else {
        // No sprite source resolved — show a neutral placeholder, never an
        // item-emoji (every catalogued item has a real sprite; a bare dot
        // here surfaces a missing icon source instead of masking it).
        el.textContent = '·';
        el.style.cssText = `display:inline-block;font-size:${Math.round(sizePx * 0.9)}px;line-height:${sizePx}px;`;
      }
      return el;
    }
    // Inline string form (used inside modal cost/get text).
    if (css) {
      return netUrl
        ? `<span class="px-icon icon-loading" data-iconsrc="${netUrl}" style="${css}">${badgeHTML}</span>`
        : `<span style="${css}">${badgeHTML}</span>`;
    }
    return '?';
  }

  iconSpanHTML(itemId, sizePx = 20) {
    return this.renderItemIcon(itemId, sizePx, 'inline');
  }

  // The detailed money icon (assets/Icons/coin.png); ground drops use
  // separate coarse art. Deliberately NOT routed through renderItemIcon /
  // ICON_SHEETS — the coin is no item-sheet icon. Three forms:
  //   coinIconHTML  — an inline <img> for modal / list HTML strings
  //   moneyHTML     — that icon plus an amount, for any money readout in HTML
  //   coinIconEl    — the same coin as a DOM element, for flashLoot's iconEl
  coinIconHTML(px = 16) {
    return `<img src="assets/Icons/coin.png?v=2" style="width:${px}px;height:${px}px;image-rendering:pixelated;vertical-align:-2px;" alt="">`;
  }
  moneyHTML(n, px = 16) {
    return `${this.coinIconHTML(px)} ${n}`;
  }
  coinIconEl(px = 28) {
    const el = document.createElement('img');
    el.src = 'assets/Icons/coin.png?v=2';
    el.alt = '';
    el.style.cssText = `width:${px}px;height:${px}px;image-rendering:pixelated;`;
    return el;
  }

  // A WORLD sprite as a DOM icon, by the texture key the renderer draws it
  // with (WORLD_ICON_URLS, baked in create()). renderItemIcon above answers
  // the same question for an ITEM; this one is for a thing on the map that is
  // not in the catalog — the chest or crate a treasure ceremony came out of.
  // A data URL paints instantly, so there is no IconNet hole to cover. Returns
  // '' for a key with no bake, which every caller reads as "use the emoji".
  // A separate height preserves integer scaling for tall furniture frames.
  worldIconHTML(texKey, sizePx = 26, frame = 0, heightPx = sizePx) {
    // The boot bake first; a frame it never baked (a building's) is cut on
    // demand by _worldIconUrl.
    const urls = window.WORLD_ICON_URLS;
    const url = (urls && (urls[texKey + ':' + frame] || (frame === 0 ? urls[texKey] : null)))
      || this._worldIconUrl?.(texKey, frame);
    if (!url) return '';
    return `<span style="display:inline-block;width:${sizePx}px;height:${heightPx}px;`
      + `background:url('${url}') center/contain no-repeat;image-rendering:pixelated;`
      + `vertical-align:middle"></span>`;
  }

  // The data URL for one frame of a world texture: the boot bake
  // (WORLD_ICON_URLS, create()) when it has it, else baked NOW from the
  // texture's own frame — a named sub-rect ('front' of the house tileset), a
  // sheet index (the castle tower's style) or a whole image — and cached
  // under the same key. A read-back, but at a tap on a dialog, never on a
  // cell crossing (CLAUDE.md), and once per key for the session. Null when
  // the texture is not loaded, so the caller draws no picture rather than a
  // broken one.
  _worldIconUrl(texKey, frame = 0) {
    const urls = window.WORLD_ICON_URLS = window.WORLD_ICON_URLS || {};
    const k = texKey + ':' + frame;
    const cached = urls[k] || (frame === 0 ? urls[texKey] : null);
    if (cached) return cached;
    if (!this.textures?.exists?.(texKey) || typeof document === 'undefined') return null;
    try {
      const tex = this.textures.get(texKey);
      const fr = tex.get(tex.frameTotal === 1 ? '__BASE' : frame);
      const src = fr?.source?.image || tex.getSourceImage();
      if (!fr || !src || !fr.width || !fr.height) return null;
      const c = document.createElement('canvas');
      c.width = fr.width; c.height = fr.height;
      c.getContext('2d').drawImage(src, fr.cutX, fr.cutY, fr.width, fr.height, 0, 0, fr.width, fr.height);
      return (urls[k] = c.toDataURL());
    } catch (e) { return null; }
  }

  // DOM inventory and gear art share one atlas. The prewarmer deduplicates
  // their resolved URLs, retaining original-source fallback for new art.
  // Handed to IconNet.prewarm shortly after boot (see update()) so the
  // treasure / trade / forge modals open with their icons already cached.
  // FIRST-USE costs, paid while nothing is happening rather than in the
  // middle of a moment: the street restore's blast (its particle textures and
  // emitters) and one text in every toast font. The first restore of a
  // session measured ~18 ms of effects against ~2 ms for the next
  // (render-loop audit, 2026-09-27); the first toast in a font ~5 ms against
  // ~1 ms. The warm text is never drawn — made invisible, destroyed at once.
  _prewarmFx() {
    if (typeof Particles !== 'undefined') Particles.warm(this, ['stone', 'trailspark', 'stonegather']);
    try {
      const fonts = new Set(Object.values(TOAST_TIER).map((t) => t.font));
      for (const font of fonts) this.add.text(-999, -999, '0m', phaserFontUI(font)).setVisible(false).destroy();
    } catch (e) { /* a warm-up never breaks the game */ }
  }

  _prewarmModalIcons() {
    const urls = new Set();
    for (const s of Object.values(ICON_SHEETS)) urls.add(domIconSheet(s.url, s.srcW, s.srcH).url);
    for (const kind of ['relic', 'armor']) {
      const defs = kind === 'relic' ? RELIC_DEFS : ARMOR_DEFS;
      for (const slot of Object.keys(defs)) {
        for (const tier of Object.keys(TIER_BY_NUM)) {
          const p = gearAssetPath(kind, slot, Number(tier));
          if (p) urls.add(domIconSheet(p).url);
        }
      }
    }
    // Keep startup prewarming to small icons. Category paintings total about
    // 27 MiB of decoded pixels; opening a modal loads its own painting over
    // the inline PIXEL RESOLVE placeholder instead of decoding them all here.
    IconNet.prewarm([...urls]);
  }

  // Canonical relic / armor icon renderer — used by BOTH the Stats modal and
  // the Buy/Re-roll relic modal so they stay perfectly in sync.
  //
  // The gear PNGs are spritesheets, not single icons:
  //   weapons + armor (Pickaxe.png, Helmet.png, …): 32×16, two 16×16 frames
  //     side-by-side. We show frame 0.
  // CSS-clip via background-image instead of an unclipped <img> — otherwise
  // the entire sheet gets crushed into the icon box ("ring looks like a
  // whole spritesheet", "armor shows 2 suits").
  // Row of obtained-relic icons, anchored top-right just below the
  // money/energy badges. Rebuilds only when the relics signature changes,
  // so calling from updateHUD every frame stays cheap.
  // Play a directional player animation on `sprite`. When dx/dy are supplied
  // (movement frame), updates this._spriteDir so the idle pose holds the last
  // walking direction — unless a device compass reading exists, in which case
  // the idle pose turns to face it. Avoids restarting the anim if the key is
  // unchanged.
  // Swap the player between the human sheets and the red dragon while the
  // Dragon Powder is active. Sets _dragonActive so
  // _playDirected routes both sprites through the looping 'dragon-fly' anim,
  // and rescales the 96×96 dragon frames down to roughly the human's size.
  _applyDragonSkin(on) {
    if (on) this._ensureAsset('dragon');
    // Guard: if the dragon spritesheet failed to load (e.g. the asset 404s on
    // a deploy), 'dragon-fly' would be a frameless anim and play() would crash
    // on currentFrame.duration. Degrade to no visual transform — the flight
    // buff (free flight + 2× damage) still works off the _dragonUntil
    // timer, which is independent of the skin.
    const ready = on && this.textures.exists('dragon')
      && (this.anims.get('dragon-fly')?.frames?.length > 0);
    this._dragonActive = ready;
    if (ready) this.playerFeetNudgeY = -PLAYER_FEET_DROP_PX * this.playerScale;
    for (const s of [this.player]) {
      if (!s) continue;
      if (ready) {
        s.setScale(this.dragonScale);
        if (s.anims.currentAnim?.key !== 'dragon-fly') s.play('dragon-fly');
      } else {
        s.setScale(this.playerScale);
        s.setFlipX(false);
        this._playDirected(s, 'idle');   // back onto the human sheet the save is owed, facing as before
      }
    }
    // A flying dragon isn't standing on the cell, so its shadow shrinks and
    // fades — the standard "it left the ground" read. Restored on landing.
    // Only the SIZE is set here: the ALPHA is written every frame by
    // _updatePlayerAura, which multiplies the level this form calls for by the
    // ghost fade, so the two can't fight over the property.
    this._syncPlayerSkin();
    if (this.playerShadow) this.playerShadow.setDisplaySize(ready ? 13 : 17, ready ? 5 : 6);
  }
  // Bake the curse palette once so the dark blue form also works in Canvas mode.
  _slimeFormTexture() {
    const key = 'player_slime_form';
    if (this.textures.exists(key)) return key;
    if (!this.textures.exists('purple_slime')) return null;
    const source = this.textures.get('purple_slime').getSourceImage();
    const canvas = document.createElement('canvas');
    canvas.width = source.width; canvas.height = source.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      if (!pixels.data[i + 3]) continue;
      const light = Math.max(pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]) / 255;
      pixels.data[i] = Math.round(42 * light);
      pixels.data[i + 1] = Math.round(74 * light);
      pixels.data[i + 2] = Math.round(180 * light);
    }
    ctx.putImageData(pixels, 0, 0);
    this.textures.addSpriteSheet(key, canvas, { frameWidth: 32, frameHeight: 32 });
    return key;
  }

  // Forced slime form overrides dragon, wizard and bicycle skins until cured.
  _syncPlayerSkin() {
    if (!this.player) return;
    const giantScale = PotionEffects.scaleMul(this.save);
    if (Conditions.meleeOnly(this.save)) {
      this.player.setScale(1.2 * giantScale);
      this.playerFeetNudgeY = -6 * giantScale;
      return;
    }
    if (this._dragonActive) {
      this.player.setScale(this.dragonScale * giantScale);
      this.playerFeetNudgeY = -PLAYER_FEET_DROP_PX * this.playerScale * giantScale;
      return;
    }
    const baseArt = SpriteLayout.playerArt(this.save);
    const desired = typeof PlayerRobeArt !== 'undefined'
      ? PlayerRobeArt.resolve(this, baseArt, this.save.playerColor) : baseArt;
    // Is the desired skin's sheet loaded and every directional anim built?
    // Runs every step, so a YES is remembered per skin (`_skinReady`): the
    // answer only ever turns from no to yes as the lazy sheets arrive, and
    // re-deriving it cost a texture lookup plus a dozen anim-key strings a
    // step for a player standing still. A NO is asked again next step.
    const art = desired && (this._skinReady === desired || (this.textures.exists(desired.sheet)
      && Object.keys(desired.directions).every(dir => ['idle', 'walk'].every(state =>
        this.anims.get(`${desired.sheet}-${state}-${dir}`)?.frames?.length > 0))
      && (this._skinReady = desired))) ? desired : null;
    this._playerArt = art;
    this.player.setScale((art?.scale ?? this.playerScale) * giantScale);
    this.playerFeetNudgeY = (art ? -art.footDrop * art.scale : -PLAYER_FEET_DROP_PX * this.playerScale) * giantScale;
  }
  // The player's opening look round (_idleGlance): screen directions, each
  // held for `ms`, played once the map is first in view — down at the
  // camera, a look left, a look right, and back. Then the pose follows
  // walking alone.
  static PLAYER_GLANCE = [
    { ms: 700, x: 0, y: 1 }, { ms: 550, x: -1, y: 0 }, { ms: 550, x: 1, y: 0 }, { ms: 400, x: 0, y: 1 },
  ];
  // The glance's pose for now (a SCREEN direction), or null once it is over.
  // It waits, facing down, while a dialog covers the map; the first step
  // ends it at once.
  _idleGlance() {
    if (this._glanceDone) return null;
    const down = MapScene.PLAYER_GLANCE[0];
    if (this._dialogOpen?.()) return down;
    const now = performance.now();
    this._glanceT0 ??= now;
    let t = now - this._glanceT0;
    for (const step of MapScene.PLAYER_GLANCE) {
      if (t < step.ms) return step;
      t -= step.ms;
    }
    this._glanceDone = true;
    // Hold the camera-facing pose it ended on until the first step.
    this._spriteDir = HeadingUp.toWorldVec(this, 0, 1);
    return null;
  }
  _playDirected(sprite, baseKey, dx, dy) {
    // The player's facing is the way they last walked — not the compass, so
    // turning the phone never spins the sprite.
    let screen = null;
    if (dx !== undefined) {
      const d = Math.hypot(dx, dy);
      if (d > 0.001) {
        this._spriteDir = { x: dx / d, y: dy / d };
        if (sprite === this.player) this._glanceDone = true;
      }
    } else if (sprite === this.player) {
      screen = this._idleGlance();
    }
    // Poses are screen directions; a heading-up map has turned the world.
    const { x, y } = screen || HeadingUp.toScreenVec(this, this._spriteDir.x, this._spriteDir.y);
    // Dragon transform: the player flies as a single-direction dragon.
    // Keep the flap looping and just mirror by heading (art faces
    // right at rest), ignoring the human walk/idle directional sheets.
    if (Conditions.meleeOnly(this.save) && sprite === this.player) {
      const key = this._slimeFormTexture();
      if (key) {
        this._syncPlayerSkin();
        sprite.anims.stop();
        this._slimeFormShown = true;
        sprite.setTexture(key, Math.floor(performance.now() / 200) % 4).setFlipX(x < 0);
        return;
      }
    }
    const restoreSlime = sprite === this.player && this._slimeFormShown;
    if (restoreSlime) this._slimeFormShown = false;
    if (this._dragonActive && sprite === this.player) {
      this._syncPlayerSkin();
      if (restoreSlime || sprite.anims.currentAnim?.key !== 'dragon-fly') sprite.play('dragon-fly');
      if (Math.abs(x) > 0.001) sprite.setFlipX(x < 0);
      sprite.anims.timeScale = 1;
      return;
    }
    let dir = 'down';
    if (Math.abs(x) > Math.abs(y)) dir = x < 0 ? 'left' : 'right';
    else if (y < 0) dir = 'up';
    if (sprite === this.player) this._syncPlayerSkin();
    // Every player sheet authors all four directions (SpriteLayout.PLAYER_ART),
    // so nothing is mirrored. Until the skin the save is owed has its sheet
    // and cycles up, the cyan farmer — the base sheet every save starts on —
    // stands in for it (a missing farmer cycle is a no-op in play(), never a
    // crash: anim_guard.test.js).
    const skin = (sprite === this.player && this._playerArt) || SpriteLayout.PLAYER_ART.farmer;
    const key = `${skin.sheet}-${baseKey}-${dir}`;
    if (restoreSlime || sprite.anims.currentAnim?.key !== key) sprite.play(key);
    sprite.setFlipX(false);
    // TIRED WALK: eases the CYCLE's frame pace toward WALK_TIRED_SLOW_MUL as
    // energy drains past Lighting.LOW_ENERGY_FRAC — the same weight the reach
    // tint reddens by (Lighting.lowEnergyFrac), so the legs visibly labour in
    // step with the warning colour rather than as a second, independent read
    // of how tired the player is. Idle keeps its own pace (standing still
    // isn't laboured); only the walk cycle sags. Every call sets timeScale,
    // not just a transition into 'walk-*', because Phaser's timeScale lives
    // on the AnimationState rather than the anim — a stale value from a
    // frame ago would otherwise ride along after energy changes.
    if (baseKey === 'walk' && sprite === this.player) {
      const w = (typeof Lighting !== 'undefined' && Lighting.lowEnergyFrac) ? Lighting.lowEnergyFrac(this) : 0;
      sprite.anims.timeScale = 1 - w * (1 - WALK_TIRED_SLOW_MUL);
    } else {
      sprite.anims.timeScale = 1;
    }
  }
  // THE ☰ MENU IS A STANDARD DIALOG. The <details id="menu"> stays the menu's
  // STATE — every entry closes it with `m.open = false` / removeAttribute
  // ('open'), and the modal gate shuts it under any other dialog — but while
  // it is open, its list (#menu-items, with every id-bound handler, the saves
  // rows and the teleport buttons already on it) is MOVED into a
  // makeModalShell box, and moved home again when it closes. One `toggle`
  // listener is the only bridge, so however the menu is closed, the dialog
  // follows. Before create() runs this never installs, and the <details>
  // falls back to its own dropdown panel.
  _installMenuDialog() {
    const menu = document.getElementById('menu');
    const items = document.getElementById('menu-items');
    if (!menu || !items) return;
    this._menuItemsEl = items;
    menu.addEventListener('toggle', () => {
      if (menu.open) this._openMenuDialog();
      else this._closeMenuDialog();
    });
    if (menu.open) this._openMenuDialog();
  }
  _openMenuDialog() {
    const menu = document.getElementById('menu');
    const items = this._menuItemsEl;
    if (!menu || !items || document.getElementById('menu-modal')) return;
    const { box, mount, mkBtn } = this.makeModalShell('menu-modal', {
      // The fixed menu fits in one view; saved-game catalogs scroll separately.
      kind: 'menu', textAlign: 'left', art: false, header: false,
      // A tap on the backdrop closes it like any dialog; the shell has
      // already removed the wrap, and the toggle brings the list home.
      onClose: () => { menu.open = false; },
    });
    box.appendChild(items);
    // THE MENU'S PAGES: "Load game" and "Developer" each open a second menu
    // (_openMenuPage) over the same <details> state, with a Back button.
    // Looked up INSIDE the list: it sits in the unmounted box here, where
    // document.getElementById cannot see it.
    for (const [id, page, title] of [['load-game', 'saves-section', 'Load game'], ['dev-tools', 'devtools', 'Developer']]) {
      const btn = items.querySelector('#' + id);
      if (!btn || btn._wired) continue;
      btn._wired = true;
      btn.addEventListener('click', (e) => { e.stopPropagation(); this._openMenuPage(page, title); });
    }
    const done = mkBtn('Close', false);
    done.style.marginTop = '10px';
    done.style.alignSelf = 'center';
    done.addEventListener('click', (e) => { e.stopPropagation(); menu.open = false; });
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:center';
    row.appendChild(done);
    box.appendChild(row);
    mount();
  }
  // A PAGE of the menu (owner, Oct 2026: the saved games under "Load game",
  // the developer tools under "Developer"): the page's markup (#menu-pages
  // › `pageId`, hidden in the list) is MOVED into a second scrolling dialog
  // (#menu-page-modal) under a Back row, and moved home when it closes —
  // the same move-and-return the list itself makes, so every id-bound
  // handler keeps its element. The <details id="menu"> stays open
  // throughout: Back reopens the main dialog, the backdrop or any other
  // dialog closes the menu (its toggle closes the page too,
  // _closeMenuDialog), and the modal gate counts neither menu dialog as a
  // dialog over the menu (modal_shell.js _syncModalGate).
  _openMenuPage(pageId, title) {
    const menu = document.getElementById('menu');
    const items = this._menuItemsEl;
    const page = document.getElementById(pageId);
    if (!menu || !items || !page) return;
    this._closeMenuPage();
    if (items.parentNode !== menu) menu.appendChild(items);
    document.getElementById('menu-modal')?.remove();
    const { box, mount, mkBtn } = this.makeModalShell('menu-page-modal', {
      kind: 'menu', textAlign: 'left', art: false, header: false, scroll: true,
      onClose: () => { menu.open = false; },
    });
    const head = document.createElement('div');
    head.className = 'menu-page-head';
    const back = mkBtn('‹ Back', false);
    back.addEventListener('click', (e) => { e.stopPropagation(); this._closeMenuPage(); this._openMenuDialog(); });
    const heading = document.createElement('div');
    heading.className = 'menu-page-title';
    heading.textContent = title;
    head.append(back, heading);
    box.appendChild(head);
    page.classList.add('menu-page');
    if (page.tagName === 'DETAILS') page.open = true;
    box.appendChild(page);
    this._menuPageEl = page;
    mount();
  }
  _closeMenuPage() {
    const page = this._menuPageEl;
    const home = document.getElementById('menu-pages');
    if (page && home && page.parentNode !== home) home.appendChild(page);
    if (page) { page.classList.remove('menu-page'); if (page.tagName === 'DETAILS') page.open = false; }
    this._menuPageEl = null;
    document.getElementById('menu-page-modal')?.remove();
  }
  _closeMenuDialog() {
    const menu = document.getElementById('menu');
    const items = this._menuItemsEl;
    this._closeMenuPage();
    if (menu && items && items.parentNode !== menu) menu.appendChild(items);
    document.getElementById('menu-modal')?.remove();
    this._syncModalGate?.();
  }

  // The movement stick is ALWAYS on screen — it's how you walk anywhere the
  // GPS isn't taking you, with or without boots, a buff, or a debug flag.
  // Nothing takes its slot any more. Idempotent, so it's safe to call from the
  // per-frame relic sync, which is what puts it up on the first frame.
  syncMovePad() {
    if (!document.getElementById('move-pad')) this.buildMovePad();
  }
  removeMovePad() {
    this._resetMovePad?.();
    delete this._resetMovePad;
    document.getElementById('move-pad')?.remove();
    this.joystickVec = { x: 0, y: 0 };
    this._movePadHeld = false;
  }
  // Virtual analog stick — bottom-right above the inventory bar. Fixed to the
  // viewport (outside #game for the usual transform-containing-block reason).
  // Pointer events drive this.joystickVec ∈ [-1, 1]² and _movePadHeld;
  // update() reads both to walk the player off the GPS while held.
  buildMovePad() {
    this.removeMovePad();
    const PAD = 110, NUB = 48;
    const HALF = (PAD - NUB) / 2;     // nub centred in the pad at rest
    const R = HALF;                   // max nub offset from pad centre
    this._installMovePadCss(PAD, NUB, HALF);
    const pad = document.createElement('div');
    pad.id = 'move-pad';
    const nub = document.createElement('div');
    nub.className = 'nub';
    pad.appendChild(nub);
    // The walk-home countdown (see _walkHomeCountdownS): seconds until the
    // character walks itself back to the GPS, drawn over the resting nub.
    const countdown = document.createElement('div');
    countdown.className = 'countdown';
    countdown.setAttribute('aria-hidden', 'true');
    pad.appendChild(countdown);
    this._movePadCountdownEl = countdown;
    this._movePadCountdownText = '';
    document.body.appendChild(pad);

    let activePtr = null;
    const reset = () => {
      const pointer = activePtr;
      activePtr = null;
      if (pointer !== null && pad.hasPointerCapture?.(pointer)) pad.releasePointerCapture(pointer);
      // Dropping .held re-arms the nub's transform transition (see the CSS
      // note), so clearing the offset here is what plays the spring-back.
      pad.classList.remove('held');
      nub.style.transform = '';
      this.joystickVec = { x: 0, y: 0 };
      this._movePadHeld = false;
    };
    this._resetMovePad = reset;
    const place = (e) => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top  + rect.height / 2;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const m = Math.hypot(dx, dy);
      if (m > R) { dx = dx / m * R; dy = dy / m * R; }
      nub.style.transform = `translate(${dx}px, ${dy}px)`;
      this.joystickVec = { x: dx / R, y: dy / R };
    };
    pad.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (typeof CompassModules !== 'undefined' && !CompassModules.tap(this, 'joystick')) return;
      activePtr = e.pointerId;
      pad.setPointerCapture(e.pointerId);
      pad.classList.add('held');
      this._movePadHeld = true;
      place(e);
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePtr) return;
      e.stopPropagation();
      place(e);
    });
    const release = (e) => {
      if (e.pointerId !== activePtr) return;
      e.stopPropagation();
      reset();
    };
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    pad.addEventListener('lostpointercapture', reset);
  }
  // The stick's looks live in one injected sheet rather than inline styles:
  // the recessed well, the domed cap and the spring-back all need states and
  // pseudo-elements that a style attribute can't express. Geometry still comes
  // from buildMovePad's constants, so the CSS and the pointer maths can't drift.
  //
  // The shape it's going for: a well sunk into the HUD (dark centre, inner
  // shadow, a lit lower rim) with a brass cap sitting proud of it (top-lit
  // dome, its own drop shadow). The stick is GOLD because gold is the
  // interaction colour — it is the single most-touched control in the game,
  // so it wears the affordance hue at full strength. The dark
  // it legible over a bright map.
  _installMovePadCss(PAD, NUB, HALF) {
    ensureStyle('move-pad-css', `
      #move-pad {
        position: fixed;
        /* Placed by fitGame, which measures what is actually left between the
           map's bottom edge and the inventory tabs: centred in that gap when
           the stick fits there, tucked just above the tabs (overlaying the
           map's bottom corner) when it doesn't. The 160px fallback is the old
           fixed offset, used only if the variable is somehow unset. */
        bottom: calc(var(--stick-bottom, 160px) + env(safe-area-inset-bottom, 0px));
        /* Right-anchored via --phone-right so the pad tucks inside the
           simulated phone column on desktop. */
        right: calc(var(--phone-right, 0px) + 16px);
        width: ${PAD}px; height: ${PAD}px; border-radius: 50%;
        z-index: 6; touch-action: none;
        user-select: none; -webkit-user-select: none;
        background:
          radial-gradient(circle at 50% 38%,
            rgba(138,116,64,0.30) 0%,
            rgba(66,52,22,0.48) 58%,
            rgba(28,22,12,0.62) 100%);
        border: 2px solid rgba(200,166,74,0.78);   /* --gold-dark / UI_CONTROL_DIM */
        box-shadow:
          inset 0 3px 12px rgba(0,0,0,0.58),
          inset 0 -2px 6px rgba(255,224,102,0.16),
          0 4px 14px rgba(0,0,0,0.48),
          0 0 0 1px rgba(0,0,0,0.42);
        -webkit-backdrop-filter: blur(3px) saturate(1.15);
        backdrop-filter: blur(3px) saturate(1.15);
        transition: border-color 140ms ease, box-shadow 140ms ease;
      }
      /* Four ticks just inside the rim — N/E/S/W, so the well reads as a
         direction control at a glance instead of a plain circle. */
      #move-pad::before {
        content: ''; position: absolute; inset: 0; border-radius: 50%;
        pointer-events: none; opacity: 0.5;
        background:
          linear-gradient(rgba(255,243,176,1), rgba(255,243,176,1)) 50% 7px / 2px 7px no-repeat,
          linear-gradient(rgba(255,243,176,1), rgba(255,243,176,1)) 50% calc(100% - 7px) / 2px 7px no-repeat,
          linear-gradient(rgba(255,243,176,1), rgba(255,243,176,1)) 7px 50% / 7px 2px no-repeat,
          linear-gradient(rgba(255,243,176,1), rgba(255,243,176,1)) calc(100% - 7px) 50% / 7px 2px no-repeat;
        transition: opacity 140ms ease;
      }
      #move-pad .nub {
        position: absolute; left: ${HALF}px; top: ${HALF}px;
        width: ${NUB}px; height: ${NUB}px; border-radius: 50%;
        /* border-box because HALF is derived as (PAD - NUB) / 2 — that only
           centres the cap in the well if NUB is the cap's OUTER size. Under
           content-box the 2px rim pushed the cap 2px down-and-right of the
           well's centre (and 2px past the rim at full deflection), which is
           what left the countdown digit below looking off-centre on it. */
        box-sizing: border-box;
        pointer-events: none;
        background:
          radial-gradient(circle at 38% 30%,
            rgba(255,247,203,0.97) 0%,
            rgba(255,214,92,0.94) 38%,
            rgba(168,128,40,0.96) 100%);
        border: 2px solid rgba(255,232,150,0.9);
        box-shadow:
          inset 0 -3px 7px rgba(96,72,18,0.55),
          inset 0 2px 4px rgba(255,255,255,0.5),
          0 3px 8px rgba(0,0,0,0.45);
        /* Only the RELEASED nub animates. While .held is on, transform is
           excluded from the transition list so the cap tracks the finger
           1:1; dropping the class on release re-arms it, so clearing the
           inline transform plays as a spring back to centre. */
        transition: transform 170ms cubic-bezier(.22,1,.36,1),
                    box-shadow 140ms ease, border-color 140ms ease;
      }
      /* Held: the well lights up and the cap lifts, so a finger already
         covering the nub still gets feedback from the ring around it. */
      #move-pad.held {
        border-color: rgba(255,224,102,0.95);
        box-shadow:
          inset 0 3px 12px rgba(0,0,0,0.5),
          inset 0 -2px 6px rgba(255,224,102,0.24),
          0 4px 16px rgba(0,0,0,0.45),
          0 0 14px rgba(255,210,58,0.5),
          0 0 0 1px rgba(0,0,0,0.42);
      }
      #move-pad.held::before { opacity: 0.75; }
      #move-pad.held .nub {
        transition: box-shadow 140ms ease, border-color 140ms ease;
        border-color: #fff8d6;
        box-shadow:
          inset 0 -3px 7px rgba(96,72,18,0.5),
          inset 0 2px 4px rgba(255,255,255,0.55),
          0 3px 10px rgba(0,0,0,0.5),
          0 0 12px rgba(255,224,102,0.6);
      }
      /* Walk-home countdown: the seconds until the character heads back to
         the GPS, stamped on the resting cap. Gold, because it is a readout of
         a CONTROL (spec §UI COLOUR LANGUAGE) — the stick it sits on — and its
         box is the whole pad, centring the digit where the resting cap sits
         whatever size a skin (css/compass_hud.css) gives the pad and cap. The shadow is CENTRED — no x/y offset — a dark halo ringing the
         glyph evenly, so the gold holds up over the cap's bright highlight and
         its darker rim alike without reading as lit from one side. Hidden
         while the stick is held (the cap is under a thumb, and there is
         nothing to count down to). */
      #move-pad .countdown {
        position: absolute; inset: 0;
        align-items: center; justify-content: center;
        pointer-events: none;
        font: ${fontUI('700 18px/1')};
        color: ${UI_GOLD};
        text-shadow: 0 0 2px rgba(12,9,4,0.95), 0 0 5px rgba(12,9,4,0.8);
        display: none;
      }
      #move-pad .countdown.on { display: flex; }
      #move-pad.held .countdown { display: none; }
      /* The spring-back is decoration — the nub is already back at centre as
         far as movement is concerned the moment the finger leaves. */
      @media (prefers-reduced-motion: reduce) {
        #move-pad, #move-pad::before, #move-pad .nub { transition: none; }
      }
    `);
  }
  // Developer spawns enter the normal creature list at the visible edge.
  // They are session-only and have their own ids, so killing one cannot
  // consume a generated world spawn.
  debugSpawnEnemy(kind) {
    if (!Combat.isEnemyKind(kind)) return 0;
    const { x: px, y: py } = playerWorldM(this);
    const edgeM = (VIEW_CELLS / 2 - 0.5) * this.cellM;
    const heading = Math.random() * Math.PI * 2;
    for (let attempt = 0; attempt < 16; attempt++) {
      const a = heading + attempt * Math.PI * 2 / 16;
      const r = edgeM - Math.random() * this.cellM;
      const x = px + Math.cos(a) * r;
      const y = py + Math.sin(a) * r;
      const entry = this._devEnemyGroundAt(x, y);
      if (!entry) continue;
      this._devEnemySeq = (this._devEnemySeq || 0) + 1;
      const creature = WorldGen.makeCreature(kind, x, y,
        `enemy_dev_${Date.now()}_${this._devEnemySeq}`, { shiny: false });
      (entry.creatures ||= []).push(creature);
      return 1;
    }
    return 0;
  }
  // Only use walkable ground in the loaded tiles of the active depth.
  _devEnemyGroundAt(wmx, wmy) {
    const tx = Math.floor(wmx / this.tileEdgeM), ty = Math.floor(wmy / this.tileEdgeM);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    if (!entry || !entry.grid) return null;
    const N = entry.cellsPerEdge || rowCells(this, ty);
    const cellM = this.tileEdgeM / N;
    const ix = Math.floor((wmx - tx * this.tileEdgeM) / cellM);
    const iy = Math.floor((wmy - ty * this.tileEdgeM) / cellM);
    if (ix < 0 || iy < 0 || ix >= N || iy >= N) return null;
    if (!WorldGen.isWalkable(entry.grid[iy * N + ix])) return null;
    return entry;
  }
  // Bump _relicsGen at every site that writes save.relics / save.armor so the
  // per-frame row rebuild can early-out by comparing a counter instead of
  // recomputing a join-string of every slot every frame.
  markRelicsDirty() { this._relicsGen = (this._relicsGen || 0) + 1; }
  // Equipped gear lives in the Relics / Armor tabs of the two-bar inventory HUD
  // (buildInventoryDOM); this is the per-frame hook that keeps the movement
  // stick on screen, guarded by a generation counter so it only does work
  // when gear actually changed (markRelicsDirty bumps the counter).
  updateRelicRow() {
    const gen = this._relicsGen || 0;
    const wandUntil = Shrines.leverActive(this.save, 'wand') ? this.save.boonUntil.wand : 0;
    if (this._relicRowGen === gen && this._relicRowWandUntil === wandUntil) return;
    this._relicRowGen = gen;
    this._relicRowWandUntil = wandUntil;
    // The stick doesn't depend on gear any more, but syncing here (idempotent)
    // is what puts it on screen on the first frame.
    this.syncMovePad();
    // Warm the work wheel's tool art for everything equipped, so a wheel's
    // centre is drawn from its first frame rather than after a fetch.
    for (const [slot, eq] of Object.entries(Gear.effectiveRelics(this.save))) {
      if (eq?.tier) this._toolTexture(slot, eq.tier);
    }
    // If a gear tab is currently showing, rebuild the inventory bars so a newly
    // bought/forged/looted relic or armor piece appears immediately.
    const cat = INV_CAT_BY_KEY[this.save.invCat];
    if (cat && cat.gear && typeof this.buildInventoryDOM === 'function') {
      this.buildInventoryDOM();
    }
  }
  // A weapon's or armour piece's stat sheet (Combat.gearStats) as it reads
  // from THIS scene: the player's calling, live reach and cell size. Lines
  // for a dialog body; gearStatsHTML for an offer's blurb.
  gearStatLines(kind, slot, tier) {
    return Combat.gearStatLines(kind, slot, tier,
      { playerClass: this.save?.playerClass, reachCells: reachCells(this), cellM: this.cellM });
  }
  gearStatsHTML(kind, slot, tier) {
    const lines = this.gearStatLines(kind, slot, tier);
    return lines.length ? `<div style="margin-top:6px;color:#9fe6ff">${lines.join('<br>')}</div>` : '';
  }
  gearIconHTML(kind, slot, tier, sizePx = 20) {
    const detailed = sizePx >= 48 && typeof DialogItemArt !== 'undefined'
      && DialogItemArt.entries[`${kind}:${slot}:${tier}`];
    const selected = kind === 'relic' && typeof SelectedItemArt !== 'undefined'
      && SelectedItemArt.relics[slot]?.[tier];
    const selectedSheet = selected && ICON_SHEETS[selected.sheet];
    const path = detailed ? detailed.sheet : selectedSheet ? selectedSheet.url : gearAssetPath(kind, slot, tier);
    if (!path) return '';
    // Each gear asset has its own sprite-sheet layout. Pick [cols, rows] + the
    // frame to show so we never squish a multi-frame strip into one cell or
    // crop a single-frame icon:
    //   bags        — 7×1 strip (one bag per tier), frame = tier-1
    //   amulet      — 6×4 sheet, frame = AMULET_FRAME_BY_TIER[tier]
    //   bug net     — single 16×16 icon
    //   everything else (tools/armor) — 32×16 two-frame sheet, show frame 0
    let sheetCols, sheetRows, frame;
    if (detailed) {
      sheetCols = DialogItemArt.columns; sheetRows = DialogItemArt.size / DialogItemArt.cell; frame = detailed.frame;
    } else if (selectedSheet) {
      sheetCols = selectedSheet.cols; sheetRows = selectedSheet.srcH / 16; frame = selected.frame;
    } else if (kind === 'relic' && slot === 'bag') {
      sheetCols = 7; sheetRows = 1; frame = tier - 1;
    } else if (kind === 'relic' && slot === 'amulet') {
      sheetCols = 6; sheetRows = 4; frame = AMULET_FRAME_BY_TIER[tier];
    } else if (kind === 'relic' && slot === 'net') {
      sheetCols = 1; sheetRows = 1; frame = 0;
    } else {
      sheetCols = 2; sheetRows = 1; frame = 0;
    }
    const col = frame % sheetCols;
    const row = Math.floor(frame / sheetCols) % sheetRows;
    const cell = detailed ? DialogItemArt.cell : 16;
    const image = detailed
      ? { url: path, width: DialogItemArt.size, height: DialogItemArt.size, x: 0, y: 0 }
      : domIconSheet(path, sheetCols * cell, sheetRows * cell);
    const scale = sizePx / cell;
    const bgW = image.width * scale, bgH = image.height * scale;
    // Gear PNGs load only when a modal first shows them — never through the
    // Phaser preloader — so on a cold cache the icon is blank for the whole
    // fetch. IconNet holds the footprint with a pulsing plate until it lands.
    const net = IconNet.ready(image.url) ? '' : ` class="px-icon icon-loading" data-iconsrc="${image.url}"`;
    return `<span${net} style="display:inline-block;vertical-align:middle;`
      + `width:${sizePx}px;height:${sizePx}px;image-rendering:pixelated;`
      + `background-image:url('${image.url}');background-size:${bgW}px ${bgH}px;`
      + `background-position:-${image.x * scale + col * sizePx}px -${image.y * scale + row * sizePx}px;"></span>`;
  }

  // How many more of `id` would fit right now (0 = full for that item).
  // Thin wrapper over Inventory.roomFor — the stack/cap math lives in
  // inventory.js (headlessly tested). Used by the chest open to detect overflow
  // BEFORE committing ("leave it for later" instead of silently dropping loot).
  invRoomFor(id) {
    return Inventory.roomFor(this.save, id);
  }

  // Add up to `n` of `id` to inventory. The stack/cap/dedupe rules live in
  // Inventory.add (inventory.js); this wrapper owns only the scene side
  // effects: persist + rebuild the inventory DOM, and the deferred 'bag full'
  // flash. Returns the count actually accepted so callers can adjust narration.
  // opts.deferRefresh keeps pickup feedback but lets a transaction commit once
  // through _finishInventoryChange after its payment and deal bookkeeping.
  addToInv(id, n = 1, silent = false, opts = {}) {
    // A book triggers its read (a page of the course, or a chest hint) the
    // instant it's picked up rather than waiting in the bag for a manual
    // Read tap — see readBook / _bookRead / _presentBookRead. It never
    // occupies an inventory slot, so it skips Inventory.add entirely; it
    // still counts as "accepted" for callers that adjust their pickup
    // narration off the return value.
    // opts.deferBookRead: the caller is about to show its OWN "you found a
    // Book" modal (a chest/trail ceremony) right after this call — showing
    // the read modal here too would stack two modals at once. Queue it
    // instead; the caller must fire it from that modal's onDismiss via
    // _revealPendingBookReads(), or the read is never shown.
    if (id === 'book') {
      if (n <= 0) return 0;
      if (typeof CompassModules !== 'undefined') CompassModules.activate(this, 'books');
      if (!silent) {
        // THE BOOK CLUB's reading (Macros.booksRead): every Book read counts,
        // found or bought — the brake on buying is
        // the counter's price ladder (shops_math.js listPrice), not this.
        this.save.booksRead = (this.save.booksRead || 0) + n;
        this._pendingBookReads = (this._pendingBookReads || 0) + n;
        // deferBookRead: the caller shows its own modal right after and will
        // reveal these itself from that modal's onDismiss. Otherwise reveal
        // now — _revealPendingBookReads shows multiple reads one at a time
        // rather than stacking them, so even a rare qty>1 grant is safe.
        if (!opts.deferBookRead) this._revealPendingBookReads();
      }
      return n;
    }
    const r = Inventory.add(this.save, id, n);
    if (!r.valid) return 0;                      // not a real item / n<=0: no-op, no persist/DOM
    if (r.accepted > 0 && !silent) this.questEvent?.('pickup');
    // The wild-finds ledger (items.js homeRecipeLocked): every grant counts
    // unless its caller says it was bought, bartered, forged or crafted.
    if (!opts.notWild) (this.save.foundWild = this.save.foundWild || {})[id] = 1;
    if (!silent) {
      // A brand-new stack surfaces on its own type tab. Switch the active tab
      // and page so the freshly-obtained item is VISIBLE — but never select it:
      // whatever was in the player's hand stays there (or stays nothing).
      // Topping up an existing stack leaves the tab alone.
      if (r.isNewStack && r.accepted > 0) {
        this.save.invCat = invCatForItem(id);
        this._invCatPage = INV_CAT_BY_KEY[this.save.invCat].page;
        const newIdx = this.save.inv.findIndex(s => s && s.id === id);
        const pos = this.invDisplayEntriesForCat(this.save.invCat).findIndex(e => e.idx === newIdx);
        this.save.invPage = pos >= 0 ? Math.floor(pos / 5) : 0;
      }
      if (!opts.deferRefresh) this._finishInventoryChange();
    }
    // Flash whenever anything was rejected — that's the player attempting to
    // exceed the cap. Deferred via setTimeout so it can't race a flashLoot the
    // caller fires right after addToInv (back-to-back add.text in the same
    // synchronous chain exhausts Phaser's text-canvas pool under the harness).
    // Coalesced so a bulk drop fires once.
    if (r.rejected > 0 && !silent && typeof this.flash === 'function' && this.add) {
      if (!this._bagFullPending) {
        this._bagFullPending = true;
        setTimeout(() => {
          this._bagFullPending = false;
          try {
            this.flashAtPlayer(BAG_FULL_MSG);
          } catch (_) {}
        }, 0);
      }
    }
    return r.accepted;
  }
  // Commit a completed inventory transaction after its payment and bookkeeping.
  _finishInventoryChange() {
    persistSave(this.save);
    this.buildInventoryDOM();
  }

  // --- Two-bar inventory helpers ------------------------------------------
  // Bounds guard for inventory replacement paths. Inventory.remove itself
  // preserves the selected stack across compaction and clears a consumed one.
  // A gear selection's -1 is below every length, so it is left alone.
  _clampSelSlot() {
    if (this.save.selSlot >= this.save.inv.length) this.save.selSlot = -1;
  }
  // Filtered, index-tagged stacks for an item category. Each element is
  // { idx, entry } where idx is the real position in save.inv (so selection +
  // every downstream save.inv[selSlot] reader keep working unchanged). Gear
  // without item kinds return [] — equipped entries come from gearEntriesForCat.
  invEntriesForCat(catKey) {
    const cat = INV_CAT_BY_KEY[catKey];
    if (!cat || !cat.kinds) return [];
    const out = [];
    (this.save.inv || []).forEach((entry, idx) => {
      if (!entry || !ITEM_BY_ID[entry.id]) return;
      if (invCatForItem(entry.id) === catKey) out.push({ idx, entry });
    });
    return out;
  }
  // One display order for tab counts, paging and pickups. Fixed-tier relics
  // remain ordinary inventory stacks after the equipped tool/weapon slots.
  invDisplayEntriesForCat(catKey) {
    const pets = catKey === 'pets' ? Pets.list(this.save).map(pet => ({ pet })) : [];
    return [...pets, ...this.gearEntriesForCat(catKey).map(gear => ({ gear })),
      ...this.invEntriesForCat(catKey)];
  }
  // Owned relic/armor slots for a gear category, in draw order. One per slot —
  // these are equipped gear (save.relics / save.armor), not save.inv stacks.
  gearEntriesForCat(catKey) {
    const cat = INV_CAT_BY_KEY[catKey];
    if (!cat || !cat.gear) return [];
    if (cat.gear === 'relic') {
      const r = Gear.effectiveRelics(this.save);
      return INV_RELIC_ORDER.filter(s => r[s]).map(s => ({ kind: 'relic', slot: s, tier: r[s].tier, temporary: !!r[s].temporary }));
    }
    const a = this.save.armor || {};
    return INV_ARMOR_ORDER.filter(s => a[s]).map(s => ({ kind: 'armor', slot: s, tier: a[s].tier }));
  }
  // Switch the active type tab and re-anchor the selection to that tab's first
  // entry (or empty). Used by the tab buttons.
  // Land the inventory on a tab that has something in it — ONCE, at boot.
  //
  // save.invCat defaults to 'seeds' and otherwise persists whatever tab was
  // last open. Either can point somewhere empty on the screen the player
  // arrives at: a fresh save opens on Seeds with nothing in it, and a
  // returning one opens on the tab it was left on, which may have been emptied
  // since. Both read as "my bag is broken" on the one screen that has no
  // history to explain it.
  //
  // Deliberately boot-only, NOT part of buildInventoryDOM: mid-session an open
  // empty tab is a CHOICE (the player tapped it, or just spent the last of a
  // stack and wants to see that), and re-homing under them there would be the
  // UI arguing with the tap they just made. At boot there is no such choice to
  // respect. addToInv already handles the other direction — a new stack pulls
  // its own tab forward.
  _settleInvCatOnBoot() {
    const has = (c) => this.invDisplayEntriesForCat(c.key).length > 0;
    const cur = INV_CAT_BY_KEY[normalizeInventoryCategory(this.save.invCat)];
    this._invCatPage = cur.page;
    if (cur && has(cur)) return;               // already showing something
    const stocked = INV_CATS.find(has);
    if (stocked) this.selectInvCat(stocked.key);   // persists + reconciles selection
  }

  selectInvCat(catKey) {
    if (!INV_CAT_BY_KEY[catKey]) return;
    this.save.invCat = catKey;
    this._invCatPage = INV_CAT_BY_KEY[catKey].page;
    this.save.invPage = 0;
    const cat = INV_CAT_BY_KEY[catKey];
    if (cat.gear) {
      this.save.selSlot = -1;
      const list = this.gearEntriesForCat(catKey);
      this.save.selGear = list[0] ? { kind: list[0].kind, slot: list[0].slot } : null;
    } else {
      // An item tab opens with NOTHING selected — the player picks, or doesn't.
      this.save.selGear = null;
      this.save.selSlot = -1;
    }
    persistSave(this.save);
    this.buildInventoryDOM();
  }

  buildInventoryDOM() {
    const PAGE = 5;
    this.save.invCat = normalizeInventoryCategory(this.save.invCat);
    if (this.save.invPage == null) this.save.invPage = 0;
    const cat = INV_CAT_BY_KEY[this.save.invCat];
    if (this._invCatPage == null || this._invCatShown !== cat.key) this._invCatPage = cat.page;
    this._invCatShown = cat.key;
    const arrowHTML = '<svg viewBox="0 0 20 40"><path class="arrow-dark" d="M18 3 1 20l17 17Z"/><path class="arrow-light" d="M17 5 3 20h14Z"/><path class="arrow-face" d="M3 20h14v15Z"/></svg>';
    const gearList = this.gearEntriesForCat(cat.key);
    const itemList = this.invEntriesForCat(cat.key);
    const displayList = this.invDisplayEntriesForCat(cat.key);

    // Reconcile the selection so the highlight always points at something IN
    // the active tab, or at "empty" (-1). A selection that no longer belongs
    // to this tab (the action handlers clamp selSlot to a raw save.inv index
    // that may belong to another category) drops to empty — it is never
    // re-anchored onto the tab's first item, which would put something in the
    // player's hand they didn't choose. We deliberately do NOT move invPage
    // to the selection — paging is driven by ◀ ▶ / tab switches / pickups,
    // not by every rebuild.
    const inCat = this.save.selSlot >= 0 && itemList.some(e => e.idx === this.save.selSlot);
    if (inCat) {
      this.save.selGear = null;
    } else {
      this.save.selSlot = -1;
      const owned = this.save.selGear &&
        gearList.some(g => g.kind === this.save.selGear.kind && g.slot === this.save.selGear.slot);
      if (!owned) this.save.selGear = null;
    }

    // Only actual entries count toward paging; blank cells are inert.
    const cellCount = displayList.length;
    const pageCount = Math.max(1, Math.ceil(Math.max(1, cellCount) / PAGE));
    if (this.save.invPage >= pageCount) this.save.invPage = pageCount - 1;
    if (this.save.invPage < 0) this.save.invPage = 0;

    // ── Type-selector bar (TOP of the two-bar HUD) ────────────────────────
    let tabs = document.getElementById('inv-tabs');
    if (tabs) tabs.remove();
    tabs = document.createElement('div');
    tabs.id = 'inv-tabs';
    // position:fixed + appended to <body> for the same containing-block reason
    // as the item bar below. Sits just above the item bar.
    // Equal grid tracks keep inert spacers at the same pitch as bordered keys.
    tabs.style.cssText = 'position:fixed;bottom:calc(118px + env(safe-area-inset-bottom, 0px));left:var(--phone-left, 0px);right:var(--phone-right, 0px);display:grid;grid-template-columns:repeat(8,minmax(0,1fr));align-items:stretch;gap:2px;padding:0 6px;z-index:6;pointer-events:auto;overflow:hidden;';
    const pageCats = INV_CATS.filter(c => c.page === this._invCatPage);
    for (let keySlot = 0; keySlot < 8; keySlot++) {
      const c = pageCats.find(c => c.keySlot === keySlot);
      if (!c) {
        const navigation = keySlot === (this._invCatPage === 0 ? 7 : 0);
        const key = document.createElement(navigation ? 'button' : 'span');
        key.className = navigation ? 'hud-tab inventory-category-nav' : 'inventory-category-spacer';
        if (navigation) {
          const next = this._invCatPage === 0;
          key.dataset.control = next ? 'next-categories' : 'previous-categories';
          key.ariaLabel = key.title = next ? 'Next categories' : 'Previous categories';
          key.innerHTML = arrowHTML;
          key.addEventListener('click', e => {
            e.stopPropagation();
            this._invCatPage = next ? 1 : 0;
            this.buildInventoryDOM();
          });
        } else key.ariaHidden = 'true';
        tabs.appendChild(key);
        continue;
      }
      const active = c.key === this.save.invCat;
      const count = this.invDisplayEntriesForCat(c.key).length;
      const tab = document.createElement('button');
      tab.dataset.cat = c.key;
      tab.title = c.label;
      tab.ariaLabel = `${c.label}, ${count} ${count === 1 ? 'entry' : 'entries'}`;
      tab.ariaPressed = String(active);
      // Layout inline, paint from .hud-tab / .hud-tab.sel (index.html).
      tab.className = active ? 'hud-tab sel' : 'hud-tab';
      tab.style.cssText =
        'position:relative;flex:1 1 0;min-width:0;height:44px;border-radius:7px 7px 0 0;cursor:pointer;' +
        'font-size:16px;line-height:1;display:flex;flex-direction:column;align-items:center;' +
        'justify-content:center;gap:1px;padding:0;overflow:hidden;';
      // Pixel icon in its own span, tinted through currentColor: the active
      // tab's icon lights gold, inactive tabs show it dimmed, so the lit-up tab
      // reads as the current category at a glance.
      const glyph = document.createElement('span');
      glyph.className = 'inventory-category-glyph';
      glyph.innerHTML = invCatIconHTML(c.key, 28);
      glyph.style.cssText = 'line-height:1;' + (active ? `color:${UI_GOLD};` : 'color:var(--bone);opacity:0.55;');
      tab.appendChild(glyph);
      // Category symbols are embossed into the metal; retain their names for
      // assistive technology and the native long-press/hover tooltip.
      // An EMPTY tab reads as empty: without this a fresh save's Relics and
      // Armor tabs looked identical to stocked ones bar a missing pip (UX audit
      // §20). The active tab always stays full strength — you're looking at it.
      if (!count && !active) tab.style.opacity = '0.45';
      // Tiny count pip so the player can see at a glance which tabs hold gear.
      if (count > 0) {
        const pip = document.createElement('span');
        pip.textContent = count;
        pip.className = 'hud-pip';
        pip.style.cssText = 'position:absolute;top:-2px;right:1px;font:700 9px var(--font-ui);padding:0 3px;border-radius:7px;line-height:13px;';
        tab.appendChild(pip);
      }
      tab.addEventListener('click', (e) => { e.stopPropagation(); this.selectInvCat(c.key); });
      tabs.appendChild(tab);
    }
    document.body.appendChild(tabs);
    tabs.querySelector('.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    // ── Item / gear slot bar (BOTTOM of the two-bar HUD) ──────────────────
    let bar = document.getElementById('inv');
    if (bar) bar.remove();
    bar = document.createElement('div');
    bar.id = 'inv';
    // The bar is the OPEN DRAWER under the tab row: painted --tab-brown, the
    // same colour the selected tab fades into (index.html .hud-tab.sel), so
    // the active tab and the panel below it read as one surface.
    bar.style.cssText = 'position:fixed;bottom:calc(66px + env(safe-area-inset-bottom, 0px));left:var(--phone-left, 0px);right:var(--phone-right, 0px);display:flex;justify-content:center;align-items:center;gap:3px;padding:4px;z-index:6;pointer-events:auto;background:var(--tab-brown, #4a3a17);';

    // 40×44, not 28×42: this is a one-handed outdoor game and the pager sat
    // well under the 44px guideline (QC/UX audit §13).
    const makeBtn = (txt, onclick, w = 40) => {
      const b = document.createElement('button');
      b.className = 'hud-btn';
      b.ariaLabel = txt === '⇅' ? 'Sort inventory' : txt === '◀' ? 'Previous inventory page' : 'Next inventory page';
      b.title = b.ariaLabel;
      b.dataset.control = txt === '⇅' ? 'sort' : txt === '◀' ? 'previous' : 'next';
      // Retain text for the standard HUD; the compass uses the same live
      // buttons with faceted gold arrowheads, independent of font rendering.
      const label = document.createElement('span');
      label.className = 'inventory-control-text';
      label.textContent = txt;
      b.appendChild(label);
      const mark = document.createElement('span');
      mark.className = 'inventory-control-mark';
      mark.ariaHidden = 'true';
      mark.innerHTML = txt === '⇅'
        ? '<svg viewBox="0 0 24 56"><defs><linearGradient id="inventory-lever-gold"><stop stop-color="#815411"/><stop offset=".45" stop-color="#fff3b2"/><stop offset=".7" stop-color="#e8b447"/><stop offset="1" stop-color="#956314"/></linearGradient><radialGradient id="inventory-lever-knob" cx="35%" cy="25%"><stop stop-color="#fff6c6"/><stop offset=".45" stop-color="#f9d15f"/><stop offset="1" stop-color="#a46d15"/></radialGradient></defs><rect x="8" y="15" width="8" height="27" rx="3" fill="url(#inventory-lever-gold)" stroke="#674515"/><path d="M3 37H21L12 54Z" fill="url(#inventory-lever-gold)" stroke="#f2d27b" stroke-width="1.3"/><circle cx="12" cy="10" r="8" fill="url(#inventory-lever-knob)" stroke="#ffdfa0" stroke-width="1.5"/><path d="M3 21H21" stroke="#f4d176" stroke-width="3" stroke-linecap="round"/></svg>'
        : arrowHTML;
      b.appendChild(mark);
      b.style.cssText = `width:${w}px;height:44px;border-radius:6px;cursor:pointer;font-size:14px;display:flex;align-items:center;justify-content:center;`;
      b.addEventListener('click', (e) => { e.stopPropagation(); onclick(); });
      return b;
    };

    // Sort (item tabs only) — group by kind then alphabetical by name. Selection
    // is re-anchored to the same item id so the highlight follows the resort.
    const KIND_ORDER = { produce: 0, seed: 1, animal: 2 };
    if (cat.kinds) {
      bar.appendChild(makeBtn('⇅', () => {
        const selId = this.save.inv[this.save.selSlot]?.id;
        this.save.inv = [...this.save.inv].sort((a, b) => {
          const ia = ITEM_BY_ID[a.id], ib = ITEM_BY_ID[b.id];
          const ka = KIND_ORDER[ia?.kind] ?? 9, kb = KIND_ORDER[ib?.kind] ?? 9;
          if (ka !== kb) return ka - kb;
          return (ia?.name || a.id).localeCompare(ib?.name || b.id);
        });
        if (selId != null) {
          const newIdx = this.save.inv.findIndex(e => e.id === selId);
          if (newIdx >= 0) {
            this.save.selSlot = newIdx;
            const pos = this.invDisplayEntriesForCat(this.save.invCat).findIndex(e => e.idx === newIdx);
            if (pos >= 0) this.save.invPage = Math.floor(pos / PAGE);
          }
        }
        persistSave(this.save); this.buildInventoryDOM();
      }));
    }
    // ◀ ▶ and the page plate only exist when the category actually spans more
    // than one page. Most do not, and three dead controls on a bar that is
    // already wider than the 352px column (5×42 slots + 3×40 buttons + the
    // plate) cost both space and attention for nothing.
    const paged = pageCount > 1;
    const pager = document.createElement('div');
    pager.className = 'inventory-pager';
    if (paged) {
      pager.appendChild(makeBtn('◀', () => {
        this.save.invPage = (this.save.invPage - 1 + pageCount) % pageCount;
        persistSave(this.save); this.buildInventoryDOM();
      }));
    }

    // One glass window contains the live item controls; standard HUD uses
    // display:contents so its established layout is unchanged.
    const itemWindow = document.createElement('div');
    itemWindow.className = 'inventory-window';
    itemWindow.style.display = 'contents';
    bar.appendChild(itemWindow);

    const slotCss = 'position:relative;width:42px;height:42px;flex:0 0 42px;border-radius:6px;font-size:22px;cursor:pointer;display:flex;align-items:center;justify-content:center;';
    const startPos = this.save.invPage * PAGE;
    for (let s = 0; s < PAGE; s++) {
      const p = startPos + s;
      const slot = document.createElement('button');
      slot.className = 'hud-slot';
      slot.style.cssText = slotCss;
      if (displayList[p]?.gear) {
        const g = displayList[p].gear;
        if (g) {
          slot.dataset.gear = `${g.kind}:${g.slot}`;
          slot.title = (typeof gearName === 'function') ? gearName(g.kind, g.slot, g.tier) : g.slot;
          const wrap = document.createElement('span');
          wrap.style.cssText = 'display:inline-block;line-height:0;';
          wrap.innerHTML = this.gearIconHTML(g.kind, g.slot, g.tier, 24);
          slot.appendChild(wrap);
          // Rarity uses the shared word/color badge; numeric tiers stay internal.
          const badge = document.createElement('span');
          badge.innerHTML = tierBadgeHTML(g.tier, 6, 2);
          badge.style.cssText = 'position:absolute;bottom:1px;left:50%;transform:translateX(-50%);line-height:10px;';
          slot.appendChild(badge);
          if (g.temporary) {
            const temporary = document.createElement('span');
            temporary.textContent = '⏳';
            temporary.title = 'Temporary equipment';
            temporary.style.cssText = 'position:absolute;top:1px;right:2px;font-size:10px;';
            slot.appendChild(temporary);
          }
          // "E" (Equipped/active) badge — only the weapon currently doing the
          // auto-engage/auto-fire (save.activeWeapon) wears it, opposite corner
          // from the tier badge so the two never collide.
          const isWeapon = g.kind === 'relic' && WEAPON_SLOTS.includes(g.slot);
          if (isWeapon && Gear.activeWeapon(this.save) === g.slot) slot.appendChild(this._equippedBadge('Active weapon'));
          slot.addEventListener('click', (e) => {
            e.stopPropagation();
            this.save.selGear = { kind: g.kind, slot: g.slot };
            this.save.selSlot = -1;
            // Highlighting a weapon is just that. Until Oct 2026 the tap
            // also made it the active one, so reading a bow's blurb silently
            // switched the fight off melee; the Equip button under the bar
            // (syncEquipButton) is the explicit act now.
            persistSave(this.save);
            this.refreshInventoryHighlight();
          });
        } else {
          // Empty gear well — no glyph. '·' is reserved for MISSING ART
          // (QC_RULES §1); using it here made five empty slots read as five
          // broken icons on a fresh save.
          slot.textContent = '';
          slot.style.cursor = 'default';
        }
      } else if (displayList[p]?.pet) {
        const pet = displayList[p].pet;
        slot.dataset.pet = pet.id;
        slot.title = itemName(pet.kind);
        slot.appendChild(this.renderItemIcon(pet.kind, 24, 'block'));
        slot.addEventListener('click', e => { e.stopPropagation(); this.presentPetMenu(pet.id); });
      } else if (displayList[p]?.entry) {
        const { idx, entry } = displayList[p];
        const item = ITEM_BY_ID[entry.id];
        slot.dataset.slot = idx;
        slot.title = item ? `${item.name}${entry.count != null ? ' ×' + entry.count : ''}` : 'empty';
        if (item) slot.appendChild(this.renderItemIcon(item.id, 24, 'block'));
        else slot.textContent = '·';
        if (entry.count != null) {
          const badge = document.createElement('span');
          if (item?.kind === 'unique_relic') {
            badge.innerHTML = tierBadgeHTML(itemTierOf(item.id), 6, 2);
            badge.style.cssText = 'position:absolute;bottom:1px;left:50%;transform:translateX(-50%);line-height:10px;';
            // Worn `equippable` jewelry (the Comet Ring) wears the weapon's
            // "E"; taken off (Gear.wearJewelry) it is a plain carried stack.
            if (UNIQUE_JEWELRY[item.id]?.equippable && jewelryWorn(this.save, item.id)) slot.appendChild(this._equippedBadge('Equipped'));
            if (entry.count > 1) {
              const count = document.createElement('span');
              count.textContent = entry.count;
              count.className = 'hud-badge';
              count.style.cssText = 'position:absolute;top:1px;right:2px;font-size:10px;';
              slot.appendChild(count);
            }
          } else {
            badge.textContent = entry.count;
            badge.className = 'hud-badge';
            badge.style.cssText = 'position:absolute;bottom:1px;right:2px;font-size:10px;padding:0 3px;border-radius:3px;line-height:12px;';
          }
          slot.appendChild(badge);
        }
        slot.addEventListener('click', (e) => {
          e.stopPropagation();
          // Tapping the already-selected stack deselects it (empty hand)
          // rather than re-selecting itself as a no-op tap.
          this.save.selSlot = (this.save.selSlot === idx) ? -1 : idx;
          this.save.selGear = null;
          persistSave(this.save);
          this.refreshInventoryHighlight();
        });
      } else {
        // Empty cells cannot be selected or focused.
        slot.disabled = true;
        slot.textContent = '';
        slot.style.cursor = 'default';
      }
      itemWindow.appendChild(slot);
    }
    if (paged) {
      pager.appendChild(makeBtn('▶', () => {
        this.save.invPage = (this.save.invPage + 1) % pageCount;
        persistSave(this.save); this.buildInventoryDOM();
      }));
      const pageLbl = document.createElement('span');
      pageLbl.textContent = `${this.save.invPage + 1}/${pageCount}`;
      pageLbl.className = 'hud-page';
      pageLbl.style.cssText = 'min-width:28px;height:22px;padding:0 6px;display:inline-flex;align-items:center;justify-content:center;border:1px solid #4a4238;border-radius:11px;font:700 11px var(--font-ui);margin-left:4px;';
      pager.appendChild(pageLbl);
      bar.appendChild(pager);
    }

    document.body.appendChild(bar);

    // Name plate — shows the selected item / gear name + effect line. Its own
    // struck box (.hud-name, index.html), stacked with NO gap between the
    // slot bar above (bottom:66) and the Eat/Read/Drink button below
    // (bottom:4..40) — same touching-edges convention as the tabs sitting
    // directly on the slot bar. Giving it a fixed box (instead of bare
    // floating text) is what stops the name/effect line from running under
    // the icons above or getting covered by the action button below.
    let nameLbl = document.getElementById('inv-name');
    if (nameLbl) nameLbl.remove();
    nameLbl = document.createElement('div');
    nameLbl.id = 'inv-name';
    nameLbl.className = 'hud-name';
    nameLbl.style.cssText = 'position:fixed;bottom:calc(40px + env(safe-area-inset-bottom, 0px));left:calc(var(--phone-left, 0px) + 6px);right:calc(var(--phone-right, 0px) + 6px);height:26px;border-radius:6px;box-sizing:border-box;padding:0 8px;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;text-align:center;font:12px/14px var(--font-ui);pointer-events:none;z-index:6;text-shadow:1px 1px 2px #000,0 0 3px #000;';
    // The WHOLE plate — title and ✦ line alike — is the tap target for the
    // full description (_openSelectedDescription), wired once here; the
    // press is swallowed like every HUD button's so the map under it never
    // sees it. refreshInventoryHighlight opts the plate into pointer events
    // only while it has a description to open.
    nameLbl.addEventListener('pointerdown', (e) => e.stopPropagation());
    nameLbl.addEventListener('click', (e) => { e.stopPropagation(); this._openSelectedDescription(); });
    nameLbl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); nameLbl.click();
    });
    document.body.appendChild(nameLbl);

    this.refreshInventoryHighlight();
  }
  // The ✦ effect line under the selected stack or relic. Title and line are
  // each one nowrap line with an ellipsis, so a long name or description is
  // cut off on a narrow phone — TAPPING ANYWHERE ON THE PLATE (title or
  // line) opens the whole sentence in a message dialog. The plate (#inv-name)
  // is pointer-events:none while it has nothing to open, so it never eats a
  // tap meant for the map; this is the one place it opts back in, by
  // recording the dialog the plate's tap (buildInventoryDOM) will show.
  // `statLines` (a weapon's or armour piece's sheet, Combat.gearStatLines)
  // follow the sentence in the dialog, one a line; the plate shows only the ✦.
  _effectLineEl(nameLbl, text, titleHTML, statLines = []) {
    const fx = document.createElement('div');
    fx.textContent = `✦ ${text}`;
    fx.style.cssText = 'font:10px/12px var(--font-ui);color:#9fe6ff;opacity:0.92;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    this._selectedDescription = { title: titleHTML, body: [`✦ ${text}`, ...statLines].join('\n') };   // catalog text, static — no markup in it
    nameLbl.style.pointerEvents = 'auto';
    nameLbl.style.cursor = 'pointer';
    nameLbl.tabIndex = 0;
    nameLbl.setAttribute('role', 'button');
    return fx;
  }
  // The one opener for the selected item's full description: the dialog the
  // last refreshInventoryHighlight recorded, or nothing when the selection
  // carries no description (the plate is then not a tap target at all).
  _openSelectedDescription() {
    if (this._selectedDescription) this.showMessageModal(this._selectedDescription);
  }
  refreshInventoryHighlight() {
    const bar = document.getElementById('inv');
    if (!bar) return;
    const cat = INV_CAT_BY_KEY[this.save.invCat] || INV_CAT_BY_KEY.seeds;
    const isGear = !!cat.gear && this.save.selSlot < 0;
    const gearKey = this.save.selGear ? `${this.save.selGear.kind}:${this.save.selGear.slot}` : null;
    [...bar.querySelectorAll('button[data-slot],button[data-gear]')].forEach(el => {
      let isSel;
      if (el.dataset.gear != null) isSel = el.dataset.gear === gearKey;
      else isSel = +el.dataset.slot === this.save.selSlot;
      // .sel carries the whole selected look (gold rim + glow, lit well) —
      // see .hud-slot in index.html. Inline paint here would outrank it.
      el.classList.toggle('sel', isSel);
    });
    const nameLbl = document.getElementById('inv-name');
    if (nameLbl) {
      nameLbl.textContent = '';
      // Back to inert until _effectLineEl records a description to open.
      this._selectedDescription = null;
      nameLbl.style.pointerEvents = 'none';
      nameLbl.style.cursor = '';
      nameLbl.removeAttribute('tabindex');
      nameLbl.removeAttribute('role');
      if (isGear) {
        const g = this.save.selGear;
        if (g) {
          const nameSpan = document.createElement('div');
          nameSpan.textContent = (typeof gearName === 'function') ? gearName(g.kind, g.slot, (g.kind === 'armor' ? this.save.armor : Gear.effectiveRelics(this.save))?.[g.slot]?.tier) : g.slot;
          nameSpan.style.cssText = 'max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
          nameLbl.appendChild(nameSpan);
          const def = gearDef(g.kind, g.slot);
          if (def && def.blurb) {
            const tier = (g.kind === 'armor' ? this.save.armor : Gear.effectiveRelics(this.save))?.[g.slot]?.tier;
            nameLbl.appendChild(this._effectLineEl(nameLbl, def.blurb,
              `<div style="margin-bottom:8px;line-height:0">${this.gearIconHTML(g.kind, g.slot, tier, 96)}</div>${nameSpan.textContent}`,
              this.gearStatLines(g.kind, g.slot, tier)));
          }
        }
      } else {
        const sel = this.save.inv[this.save.selSlot];
        const it = sel && ITEM_BY_ID[sel.id];
        if (it) {
          const borrowed = Macros.scholarLoaned(this.save, sel.id);
          const nameTxt = (sel.count != null ? `${it.name} ×${sel.count}` : it.name)
            + (borrowed ? ` · ${borrowed} on loan` : '')
            + (WAND_SPEC[sel.id] ? ` · ${wandReadyIn(this.save, sel.id) > 0
              ? `rests ${shortDuration(wandReadyIn(this.save, sel.id))}`
              : `${wandChargesLeft(this.save, sel.id)}/${WAND_SPEC[sel.id].charges} charges`}` : '');
          const effect = (typeof ITEM_EFFECTS !== 'undefined') ? ITEM_EFFECTS[sel.id] : null;
          const nameSpan = document.createElement('div');
          nameSpan.className = 'inventory-selected-name';
          const nameIcon = this.renderItemIcon(it.id, 20, 'block');
          nameIcon.className = `${nameIcon.className || ''} inventory-name-icon`;
          const nameText = document.createElement('span');
          nameText.textContent = nameTxt;
          nameSpan.appendChild(nameIcon);
          nameSpan.appendChild(nameText);
          nameSpan.style.cssText = 'max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
          nameLbl.appendChild(nameSpan);
          if (effect) {
            nameLbl.appendChild(this._effectLineEl(nameLbl, effect,
              `<div style="margin-bottom:8px;line-height:0">${this.iconSpanHTML(sel.id, 96)}</div>${it.name}`));
          }
        }
      }
    }
    this.syncEatButton();
    this.syncConsumableButton();
    this.syncEquipButton();
    this.syncFurnitureFlipButton();
    this.syncSeedButton();
  }

  syncSeedButton() {
    const seed = getSelectedSlot(this.save);
    const existing = document.getElementById('seed-plant-btn');
    if (!seed || ITEM_BY_ID[seed.id]?.kind !== 'seed' || !(seed.count > 0)) { existing?.remove(); return; }
    const button = existing || this._hudActionButton('seed-plant-btn', { onClick: () => plantSelectedSeed(this) });
    button.textContent = 'Till & plant';
    button.title = 'Prepare soil and plant this seed where you stand';
  }

  // Facing belongs to the held preview, never to a fungible inventory stack.
  syncFurnitureFlipButton() {
    const sel = getSelectedSlot(this.save);
    const existing = document.getElementById('furniture-flip-btn');
    if (this._furnitureFlipItem !== sel?.id) {
      this._furnitureFlipItem = sel?.id;
      this._furnitureFlip = false;
    }
    if (!furnitureSpec(sel?.id)?.flip) { existing?.remove(); return; }
    const btn = existing || this._hudActionButton('furniture-flip-btn', { onClick: () => {
      if (!furnitureSpec(getSelectedSlot(this.save)?.id)?.flip) return;
      this._furnitureFlip = !this._furnitureFlip;
      this.refreshInventoryHighlight();
    } });
    btn.textContent = 'Flip';
    btn.ariaPressed = String(!!this._furnitureFlip);
    const name = document.getElementById('inv-name');
    const icon = name?.querySelector('.inventory-name-icon');
    if (icon) icon.style.transform = this._furnitureFlip ? 'scaleX(-1)' : '';
  }

  // The "E" (Equipped) badge on an inventory slot: the weapon doing the
  // auto-engage / auto-fire (save.activeWeapon) and worn equippable jewelry
  // (jewelryWorn) wear it, opposite corner from the tier badge so the two
  // never collide.
  _equippedBadge(title) {
    const eBadge = document.createElement('span');
    eBadge.textContent = 'E';
    eBadge.title = title;
    eBadge.className = 'hud-badge';
    eBadge.style.cssText = `position:absolute;top:1px;left:2px;font-size:10px;padding:0 3px;border-radius:3px;line-height:12px;background:${UI_GOLD};color:#3a3322;`;
    return eBadge;
  }
  // Equip / Unequip button — the Eat button's slot, shown while a WEAPON is
  // highlighted in the Relics tab, or a carried piece of `equippable`
  // jewelry (UNIQUE_JEWELRY — the Comet Ring) anywhere it is highlighted.
  // Gear selection clears selSlot; selecting a carried relic clears selGear,
  // so its Eat / Use action appears instead.
  // Equip makes the highlighted weapon fight (Gear.selectWeapon). Unequip
  // leaves the player unarmed and stops automatic attacks (Gear.unequipWeapon).
  // This is the ONE way the active weapon changes by hand; tapping a slot
  // only highlights it. For jewelry, Equip / Unequip puts the piece on or
  // takes it off (Gear.wearJewelry): off, its effect stops and it is a plain
  // stack in the bag; a reload keeps the choice.
  syncEquipButton() {
    const g = this.save.selGear;
    const existing = document.getElementById('equip-btn');
    const cat = INV_CAT_BY_KEY[this.save.invCat];
    const isWeapon = !!cat?.gear && g?.kind === 'relic' && WEAPON_SLOTS.includes(g.slot)
      && !!Gear.effectiveRelics(this.save)[g.slot];
    const jewel = !isWeapon && getSelectedSlot(this.save)?.id;
    const isJewel = !!jewel && !!UNIQUE_JEWELRY[jewel]?.equippable;
    if (!isWeapon && !isJewel) { existing?.remove(); return; }
    const active = isWeapon ? Gear.activeWeapon(this.save) === g.slot : jewelryWorn(this.save, jewel);
    const tier = isWeapon ? Gear.effectiveRelics(this.save)[g.slot]?.tier : null;
    const verb = active ? 'Unequip' : 'Equip';
    const label = `${isWeapon ? this.gearIconHTML('relic', g.slot, tier, 20) : this.iconSpanHTML(jewel, 20)} ${verb}`;
    // Same seat and face as the Drink button (control gold: a thing you
    // press), bottom-right under the inventory bar.
    const btn = existing || this._hudActionButton('equip-btn', { onClick: () => {
      const sel = this.save.selGear;
      const ring = !sel && getSelectedSlot(this.save)?.id;
      if (ring && UNIQUE_JEWELRY[ring]?.equippable) {
        Gear.wearJewelry(this.save, ring, !jewelryWorn(this.save, ring));
      } else {
        if (!sel || !WEAPON_SLOTS.includes(sel.slot)) return;
        if (Gear.activeWeapon(this.save) === sel.slot) {
          Gear.unequipWeapon(this.save);
          this._swing = null;
          this._staffCharge = null;
          this._meleeWeaponSprite?.setVisible(false);
          this.swordSwingGfx?.clear();
        } else Gear.selectWeapon(this.save, sel.slot);
      }
      this.markRelicsDirty();
      persistSave(this.save);
      this.buildInventoryDOM();   // the "E" badge moves; refreshes this button too
    } });
    btn.dataset.slot = isWeapon ? g.slot : jewel;
    btn.innerHTML = label;
  }
  // ONE fixed action button under the inventory bar (Equip, Eat, Throw,
  // Drink / Use): the seat and face every one shares — control gold unless
  // the row says otherwise (`ink`, `border`), `css` appended for its own
  // needs — the press swallowed and `onClick` run. Appended to the body.
  _hudActionButton(id, { ink = UI_GOLD, border = UI_GOLD_DARK, css = '', onClick }) {
    const btn = document.createElement('button');
    btn.id = id;
    btn.className = 'hud-action';
    btn.style.cssText =
      'position:fixed;' +
      'bottom:calc(4px + env(safe-area-inset-bottom, 0px));' +
      'right:calc(var(--phone-right, 0px) + 8px);z-index:7;' +
      'display:flex;align-items:center;gap:6px;' +
      'padding:6px 10px;border-radius:8px;cursor:pointer;' +
      `color:${ink};border:2px solid ${border};` +
      'font:700 12px var(--font-ui);' + css;
    btn.addEventListener('click', (e) => { e.stopPropagation(); onClick(e); });
    document.body.appendChild(btn);
    return btn;
  }

  // Eat button — appears bottom-right when the selected stack is food.
  // Tapping the player sprite to eat works too (interact.js 'eat' handler),
  // but on a small screen the body is fiddly to hit; this surfaces an
  // explicit affordance below the inventory bar.
  syncEatButton() {
    const sel = this.save.inv?.[this.save.selSlot];
    // A Crow Feather carries no ordinary FOOD_ENERGY — it only works through
    // the hard-mode zero-energy lockout (eatSelected), reviving to a tenth of
    // the bar, so the button only appears for it while that lockout actually
    // holds (never in easy mode, never above 0 energy).
    const featherRevive = !!sel && sel.id === 'crow_feather' && this._zeroEnergyLocked();
    const restore = (sel && typeof FOOD_ENERGY !== 'undefined') ? FOOD_ENERGY[sel.id] : null;
    const existing = document.getElementById('eat-btn');
    if (restore == null && !featherRevive) { existing?.remove(); return; }
    // THE COOLDOWN IS SHOWN ON THE BUTTON, in the two shapes the rest of the
    // game already uses for a wait: the exact number (shortDuration — every
    // wait the player can read goes through it) and a bar that fills as the
    // wait runs out. The bar is what makes it readable at a glance mid-chew;
    // the number is what makes it readable to the second. Both come off
    // Energy.eatCooldownLeft, the same call eatSelected refuses on — one
    // expression, so the greyed face and the refused tap can't disagree.
    // Potions have their own Drink button (syncConsumableButton) and never
    // appear here, which is the whole of their exemption.
    const cdLeft = Energy.eatCooldownLeft(this.save);
    const cooling = cdLeft > 0;
    const fishWait = Energy.fishRegenWait(this.save, sel?.id);
    this._eatFishShown = fishWait > 0 ? shortDuration(fishWait) : '';
    // DOWN AND LOCKED OUT (hard mode, empty bar — _zeroEnergyLocked): every
    // food but the feather is refused by eatSelected, so the button wears the
    // same dimmed face the cooldown does. Same expression both sides read, so
    // the grey button and the refused tap can't disagree.
    // _eatLockShown holds the raw lockout for _tickEatButton's change check.
    this._eatLockShown = this._zeroEnergyLocked();
    const locked = this._eatLockShown && !featherRevive;
    const dim = cooling || locked || fishWait > 0;
    // Held so _tickEatButton knows when the readout has actually changed and
    // this rebuild is worth running again (it drives the bar every frame, but
    // the label only moves on the whole second).
    this._eatCdShown = cooling ? shortDuration(cdLeft) : '';
    // While the gate refuses, the wait REPLACES the "+N⚡" it would otherwise
    // advertise: the restore isn't the actionable number until the bar fills.
    const eatVerb = ITEM_BY_ID[sel?.id]?.reusable ? 'Drink' : 'Eat';
    const text = cooling ? `${eatVerb} ${this._eatCdShown}`
      : fishWait > 0 ? `Stronger regen ${this._eatFishShown}`
      : featherRevive ? `Use → ${FEATHER_REVIVE_ENERGY}⚡`
      : Energy.fishRegenTotal(sel?.id) ? `${eatVerb} ${restore}⚡/${shortDuration(Energy.FISH_REGEN_MS)}`
      : CONSUMABLE_SPEC[sel?.id]?.eatLabel ? `${eatVerb} · ${CONSUMABLE_SPEC[sel.id].eatLabel} ${shortDuration(CONSUMABLE_SPEC[sel.id].durationMs)}`
      : `${eatVerb} +${restore}⚡`;
    const btn = existing || this._makeEatButton();
    // The icon is rebuilt only when the SELECTED STACK changes, not on every
    // repaint: this method now runs once a second for the whole cooldown, and
    // re-writing a background-image span at that cadence is churn for a glyph
    // that hasn't moved. The countdown itself is text, so it costs nothing.
    if (btn.dataset.id !== sel.id) {
      btn.dataset.id = sel.id;
      btn.querySelector('.eat-ico').innerHTML = this.iconSpanHTML(sel.id, 20);
    }
    btn.querySelector('.eat-txt').textContent = text;
    // Ready is the button's own green; cooling is that same green gone dim —
    // never the control gold, which in this palette means "a thing you press"
    // and would read as a different button rather than the same one waiting.
    btn.style.color = dim ? EAT_COOLING_INK : UI_GREEN;
    btn.style.borderColor = dim ? EAT_COOLING_EDGE : '#4a8c4a';
    btn.style.cursor = dim ? 'default' : 'pointer';
    this._paintEatCooldownBar(btn, cdLeft);
  }

  // Build the Eat button's element once. Split out of syncEatButton because
  // the button carries the cooldown bar as a child, so a plain
  // `innerHTML = label` on the whole button would wipe it.
  _makeEatButton() {
    // Bottom-right, BELOW the inventory bar (the bar bottom sits at
    // safe-area + 48px, so a button at safe-area + 4px sits in the gap
    // underneath) — the shared seat. overflow:hidden clips the cooldown bar
    // to the rounded corners; the fixed position is also what makes the
    // bar's absolute placement resolve against the button rather than the
    // page. NOT `disabled` while cooling: a disabled button swallows the tap
    // without running the handler, so the stopPropagation never fires and
    // the press falls through to the world underneath — tilling the ground
    // behind the button. eatSelected owns the refusal instead.
    const btn = this._hudActionButton('eat-btn', { ink: UI_GREEN, border: '#4a8c4a', css: 'overflow:hidden;', onClick: () => {
      this.eatSelected();
      this.syncEatButton();   // refresh count / hide if stack ran out
    } });
    // The bar sits along the BOTTOM EDGE rather than washing over the face:
    // a shroud across a button this small swallows its own label, and the
    // label is carrying the exact number.
    const bar = document.createElement('span');
    bar.className = 'eat-cd';
    bar.style.cssText =
      'position:absolute;left:0;bottom:0;height:3px;width:0;' +
      `background:${UI_GREEN};pointer-events:none;`;
    const lbl = document.createElement('span');
    lbl.className = 'eat-lbl';
    lbl.style.cssText = 'display:flex;align-items:center;gap:6px;';
    const ico = document.createElement('span');
    ico.className = 'eat-ico';
    ico.style.cssText = 'display:flex;align-items:center;';
    const txt = document.createElement('span');
    txt.className = 'eat-txt';
    lbl.append(ico, txt);
    btn.append(bar, lbl);
    return btn;
  }

  // Size the cooldown bar. It FILLS as the wait runs down — a full bar is a
  // ready button — so the growing green and the shrinking number both point
  // the same way: toward the next bite.
  _paintEatCooldownBar(btn, leftMs) {
    const bar = btn.querySelector('.eat-cd');
    if (!bar) return;
    const done = 1 - clamp01(leftMs / Energy.eatCooldownSpan(this.save));
    // Hidden outright when there is nothing to count: a permanently full bar
    // under a ready button is just a green line with no meaning.
    bar.style.width = leftMs > 0 ? `${done * 100}%` : '0';
  }

  // Drive that readout. The bar is re-sized every frame (one style write on an
  // element that only exists while food is selected) so it climbs smoothly;
  // the full rebuild runs only when the whole-second reading changes — which
  // includes the tick the wait ends on, and that is what un-greys the button.
  // A tome's Read button counts its wait down (the row's `label`, off
  // _tomeWait); the button is rebuilt only when that readout moves, so the
  // text changes on the whole second and nothing is written in between.
  _tickConsumableButton() {
    const btn = document.getElementById('consumable-btn');
    const cfg = btn && CONSUMABLE_SPEC[btn.dataset.id];
    if (!cfg || !(cfg.cooldownMs > 0) || !cfg.label) { this._tomeCdShown = null; return; }
    const shown = cfg.label(this, cfg);
    if (shown !== this._tomeCdShown) { this._tomeCdShown = shown; this.syncConsumableButton(); }
  }
  _tickEatButton() {
    const btn = document.getElementById('eat-btn');
    if (!btn) { this._eatCdShown = null; return; }
    const left = Energy.eatCooldownLeft(this.save);
    this._paintEatCooldownBar(btn, left);
    const shown = left > 0 ? shortDuration(left) : '';
    // Also rebuild when the bar empties or refills, which greys / un-greys it.
    const locked = this._zeroEnergyLocked();
    const fishWait = Energy.fishRegenWait(this.save, getSelectedSlot(this.save)?.id);
    const fishShown = fishWait > 0 ? shortDuration(fishWait) : '';
    if (shown !== this._eatCdShown || locked !== this._eatLockShown || fishShown !== this._eatFishShown) this.syncEatButton();
  }

  // Book / Honey Read / Use button. Mirror of syncEatButton — sits next
  // to the Eat button (or in the same spot when food isn't selected). This
  // is THE way to use a self-targeted consumable (a tap on your own feet was
  // too easy to trigger accidentally while tilling / planting under the player).
  hatchEgg() {
    const selectedId = this.save.inv?.[this.save.selSlot]?.id;
    const at = playerWorldM(this), cell = this.playerToWorldCell();
    const result = EggHatch.hatch(this.save, Math.random, { ...at, tx: cell.tx, ty: cell.ty, depth: this.depth || 0 }, selectedId);
    if (!result.ok) {
      if (result.reason === 'full') this.flash('Make room for a pet first.');
      return false;
    }
    this._eggHatchTracker = null;
    if (result.creature) {
      const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
      entry?.creatures?.push(CreatureSpawns.createOwned('eggs', result.creature.id, result.creature.kind, at.x, at.y, result.creature.id, result.creature));
    }
    this.save.selSlot = this.save.inv.findIndex(item => item.id === selectedId);
    this._clampSelSlot();
    persistSave(this.save);
    this.buildInventoryDOM();
    // The hatch is a ceremony (SceneModals.showBabyFound): the offer modal
    // that asked has already closed, so the card stands alone.
    this.showBabyFound(result.petId, 'egg');
    return true;
  }

  _tickThrowButton() {
    const id = getSelectedSlot(this.save)?.id;
    if (!CONSUMABLE_SPEC[id]?.throwCooldownMs && !isPotion(id)) { this._throwButtonState = null; return; }
    const state = `${id}:${this.throwActionLabel()}:${this.canThrowItem(id)}`;
    if (state === this._throwButtonState) return;
    this._throwButtonState = state;
    this.syncConsumableButton();
  }

  syncConsumableButton() {
    const sel = this.save.inv?.[this.save.selSlot];
    const existing = document.getElementById('consumable-btn');
    const cfg = sel && CONSUMABLE_SPEC[sel.id];
    let throwBtn = document.getElementById('potion-throw-btn');
    if (sel && isPotion(sel.id) && sel.count > 0) {
      if (!throwBtn) {
        // Beside the Drink button, to its left.
        throwBtn = this._hudActionButton('potion-throw-btn', { css: 'right:calc(var(--phone-right, 0px) + 130px);', onClick: () => {
          const id = getSelectedSlot(this.save)?.id;
          if (isPotion(id)) this._throwItem(id);
          this.syncConsumableButton();
        } });
      }
      throwBtn.textContent = this.throwActionLabel();
      throwBtn.disabled = !this.canThrowItem(sel.id);
    } else throwBtn?.remove();
    // Only a row with an ACTION gets the button. The foods with an extra
    // effect (rainberry, pairy, coffee) keep tuning rows in CONSUMABLE_SPEC
    // but no verb — they go through Eat — and without this check the
    // rainberry grew a second button reading "undefined".
    if (!cfg || !(cfg.verb || cfg.label) || (sel.count ?? 0) <= 0) { existing?.remove(); return; }
    const iconHtml = this.iconSpanHTML(sel.id, 20);
    const label = `${iconHtml} ${cfg.label ? cfg.label(this, cfg) : cfg.verb}`;
    const syncState = button => {
      button.disabled = !!cfg.disabled?.(this, cfg);
      button.style.opacity = button.disabled ? '0.55' : '1';
      button.style.cursor = button.disabled ? 'default' : 'pointer';
      // Eggs keep Eat and Hatch available without overlapping the controls.
      button.style.bottom = EggHatch.isEgg(sel.id)
        ? 'calc(46px + env(safe-area-inset-bottom, 0px))'
        : 'calc(4px + env(safe-area-inset-bottom, 0px))';
    };
    if (existing) { existing.innerHTML = label; existing.dataset.id = sel.id; syncState(existing); return; }
    // The Eat button's seat (the two are mutually exclusive in normal play:
    // Eat = food selected, this = a book, a honey, a potion), in control
    // gold rather than Eat's green.
    const btn = this._hudActionButton('consumable-btn', { onClick: () => {
      const id = btn.dataset.id;
      const entry = CONSUMABLE_SPEC[id];
      if (!entry) return;
      if (entry.immediate) {
        this._useConsumable(id);
        this.syncConsumableButton();
        return;
      }
      // Mirror the interact.js use-consumable flow: confirmation modal,
      // accept consumes 1 and triggers the action.
      const item = ITEM_BY_ID[id];
      // A `secondary` row (the rope's Up) becomes the modal's middle button:
      // its own method, its own live disabled test, the same consume-then-
      // resync flow as the primary.
      const sec = entry.secondary;
      let secondary = sec ? {
        label: sec.label,
        disabled: typeof sec.disabled === 'function' ? sec.disabled(this, entry) : !!sec.disabled,
        onClick: () => {
          if (typeof this[sec.method] === 'function') this[sec.method]();
          this.syncConsumableButton();
        },
      } : undefined;
      this.showOfferModal({
        kind: 'use',
        title: entry.title,
        art: entry.art,
        get: typeof entry.get === 'function' ? entry.get(this, entry) : entry.get,
        cost: `1× ${this.iconSpanHTML(id)} ${item?.name || id}`,
        canAfford: typeof entry.usable === 'function' ? entry.usable(this, entry) : true,
        acceptLabel: entry.acceptLabel || entry.verb,
        secondary,
        onAccept: () => { this._useConsumable(id); this.syncConsumableButton(); },
      });
    } });
    btn.dataset.id = sel.id;
    btn.innerHTML = label;
    syncState(btn);
  }
}
// The modal shell's methods (makeModalShell, showMessageModal, showOfferModal,
// showChestRewardModal, _installModalPadGate) live in modal_shell.js as the
// SceneModals mixin; this puts them on the scene. It throws if a copy of any
// of them is still defined above.
installSceneMixin(MapScene, SceneModals);
// The scene's geography (the GPS / compass / lifecycle consumer of Geo, and
// the 3x3 tile loading around the fix with its retry) lives in scene_geo.js
// as the SceneGeo mixin — same install, same throw on a stale copy.
installSceneMixin(MapScene, SceneGeo);
// The creature sim and per-tile spawning (spawnInTile, spawnCaveCreatures,
// wanderCreatures and the wild crow's tick, the catch wheel and
// catchCreature) live in scene_creatures.js as the SceneCreatures mixin —
// same install, same throw on a stale copy.
installSceneMixin(MapScene, SceneCreatures);
// The shops and their offers (shopInteract and the starter-shop lookups, the
// delivery / relic / themed / smelt / wizard / trader / castle / blacksmith
// offers, the quest board) live in scene_shops.js as the SceneShops mixin —
// same install, same throw on a stale copy.
installSceneMixin(MapScene, SceneShops);
installSceneMixin(MapScene, SceneFire);
// create() (world, layers, camera and HUD wiring at boot) is scene_create.js;
// the bag's potions, tomes, scrolls, powders and food are scene_consumables.js;
// the inn, guildhall, Home tabs, fort slots and trailer are scene_venues.js;
// street restoration, lamps and the trail's prizes are scene_streets.js.
installSceneMixin(MapScene, SceneCreate);
installSceneMixin(MapScene, SceneConsumables);
installSceneMixin(MapScene, ScenePets);
installSceneMixin(MapScene, SceneElevators);
installSceneMixin(MapScene, SceneArena);
installSceneMixin(MapScene, SceneSchoolyard);
installSceneMixin(MapScene, SceneSky);
installSceneMixin(MapScene, SceneVenues);
installSceneMixin(MapScene, SceneFurniture);
installSceneMixin(MapScene, SceneStreets);
installSceneMixin(MapScene, SceneBoss);

// Before any pipeline exists: the shine/glow FX draw under the map camera's
// scissor otherwise (render.js guardPreFxScissor).
Render.guardPreFxScissor();
const game = window.__game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  // The canvas BACKING STORE, in device px — see the canvas-resolution note by
  // W/H. With Scale.NONE, Phaser sets canvas.width to the game size and the
  // canvas's CSS size to game size × zoom, so the reciprocal zoom lays a
  // device-resolution buffer back out at the logical 352×844 that #game's own
  // transform expects. The camera zoom that puts logical coordinates back on
  // that buffer is applied in create() (applyRenderScale).
  width: W * RENDER_SCALE, height: H * RENDER_SCALE,
  zoom: 1 / RENDER_SCALE,
  backgroundColor: '#000',
  pixelArt: true,
  // Phaser 3.87 preallocates three square pre-FX targets every 32px up to
  // the canvas width, plus three full-size targets. At 1179×2826 that pool
  // alone is ~228 MiB of RGBA pixels, even before any shiny uses it.
  // Default to the light/spark fallback; the menu can opt in on this device.
  disablePreFX: !GRAPHICS_FX_ENABLED,
  disablePostFX: true,
  // Keep the configured cadence across display rates; 0 = uncapped (?fps=0).
  fps: { limit: FPS_LIMIT },
  callbacks: { preBoot: (game) => installFrameCadence(game.loop) },
  scene: [MapScene],
  scale: { mode: Phaser.Scale.NONE },
  // Phaser's loader defaults to maxParallelDownloads: 32. ASSETS in
  // assets.js already exceeds that, and the queue-pump fails to move the
  // remaining files into inflight after the first 32 finish — the scene
  // stalls in LOADING forever, leaving the game frozen on a black canvas
  // (and the test harness timing out on "scene never booted"). Bump the
  // cap above the asset count so every file fits in one batch; nothing in
  // this project is big enough to make parallel downloads a network
  // concern.
  loader: { maxParallelDownloads: 128 },
  // No audio in this game — disable both backends so Phaser uses the
  // NoAudioSoundManager and never creates an AudioContext. Without this the
  // browser logs a "failed to start the audio device" warning on iOS/Android
  // because Web Audio can't start before the first user gesture.
  audio: { noAudio: true, disableWebAudio: true },
  // Phaser defaults to ONE touch pointer (pointers[1]; pointers[0] is the
  // mouse). With a single slot, holding the movement stick — a plain DOM
  // element whose touches still bubble to Phaser's window listeners —
  // occupies the only pointer, so a world tap with the other thumb is
  // silently dropped. Worse, a touchend that never reaches Phaser (see the
  // stuck-pointer sweeper in create()) strands that one pointer `active`
  // forever and ALL canvas taps die until reload. Three slots covers
  // stick + tap + one stray finger.
  input: { activePointers: 3 },
});

// Follow the screen. fitGame re-runs on resize, orientationchange and visual-
// viewport changes, and publishes its scale through this hook; devicePixelRatio
// moves too, when a window is dragged between monitors or the browser zooms. If
// the canvas didn't follow, it would keep a backing store sized for the old
// screen. The same memory cap applies at boot and after every resize.
//
// The epsilon is not a tuning knob: resizing a WebGL drawing buffer reallocates
// it, and fitGame fires on every resize event, so a scale that wobbles in the
// last decimal (iOS Safari's toolbar collapsing mid-scroll does exactly this)
// must not reallocate the buffer on every frame of the wobble. A change too
// small to see is a change not worth paying for.
window.__onGameScaleChange = () => {
  const next = renderScale();
  if (Math.abs(next - RENDER_SCALE) < 0.01) return;
  RENDER_SCALE = next;
  // setZoom first: ScaleManager.resize reads the CURRENT zoom to work out the
  // canvas's CSS size, so a stale one would lay the new buffer out at the wrong
  // number of CSS px and #game's transform would compound the error.
  game.scale.setZoom(1 / RENDER_SCALE);
  // Phaser skips CSS size writes in resize() when zoom is exactly 1. The
  // preceding setZoom then leaves the OLD backing size as CSS pixels when
  // switching to the Canvas cap. Seat the new buffer in the logical box
  // before resize refreshes input bounds, without reallocating twice.
  game.canvas.style.width = `${W}px`;
  game.canvas.style.height = `${H}px`;
  game.scale.resize(W * RENDER_SCALE, H * RENDER_SCALE);
  // The resize grows each camera to the new buffer but leaves its transform
  // alone, so the zoom is still the OLD render scale — which would draw the
  // logical grid at the wrong size on a correctly-sized canvas. Re-point it.
  // Paused scenes still render (including their UI camera), and can resume
  // after a background resize. Keep their transforms current too.
  for (const scene of game.scene.getScenes(false)) {
    if (!scene.cameras?.main) continue;
    applyRenderScale(scene.cameras.main);
    if (scene.uiCam) {
      scene.uiCam.setViewport(0, 0, W * RENDER_SCALE, H * RENDER_SCALE);
      applyRenderScale(scene.uiCam);
    }
    scene._applyMapZoom?.();
  }
};
