# Combat, energy and Home

Detail doc for damage, energy, timed effects, pets and Home. The root
`CLAUDE.md` owns the overview; read this before changing combat or survival
mechanics.

## Combat, energy and Home

- Visit creatures use the ordinary movement, collision, concealment and attack
  gates. Sproutling heals eight HP per second and retreats permanently after
  one landed hit; Corrupticore and Gargirl retreat for 2.5 seconds then return.
  Fungusaur grows up to 1.8 times its size and three times its attack power as
  HP falls. Watcher and Darkling never attack and leave after five and two
  active minutes respectively. Their visit clocks survive reloads.
- Cockathrice petrifies only within five cells, clear sight, and a 35-degree
  cone around the player's facing. Spectrus creates at most three harmless
  six-second copies every eight seconds; hitting one dissolves it without a
  reward. Copies cannot be caught. Rare summoners replace defeated minions
  while respecting their live cap and the child's terrain rules.
- Leviathan stays in water until its ink lands, then pursues on land for ten
  seconds, renewing the hunt on a landed blow. Tidal Force remains on the
  shoreline; Locylady remains in water. Infernal fireballs explode over a
  1.5-cell radius through the shared swept projectile and line-of-sight rules.
- Portacular's quarter-chance hit effect loads a safe landing on an adjacent
  floor before moving the player. It respects progression locks, so a downward
  shift from L2 requires the repaired elevator route. Failed loads, unsafe
  destinations, player movement or a changed floor cancel the shift.

- Rare encounter attacks use the ordinary landed-hit pipeline, including damage
  immunity and mitigation. Per-hit `conditionDurationMs` and `conditionOptions`
  configure a dose without changing the global condition definition. Nighthop
  curse stars select a seeded debuff for ten seconds and do not stack poison
  duration. Shadow Scorpion venom is a separate stronger poison, also prevented
  by the antidote shrine boon and cleared by ordinary cures.
- Mute blocks scrolls, tomes and staff attacks for two foreground minutes.
  Judge's three-minute slime curse blocks spells, ranged weapons and hand throws,
  forces bare melee without changing saved equipment, and renders a dark blue
  slime palette on both Canvas and WebGL. Expiry restores the selected weapon
  and player art. Ordinary condition cures remove either curse.
- Roc knockback uses the shared swept Whirlwinds displacement so walls and
  blocked cells stop the push. Spectrus illusions dissolve when hit without
  damage rewards, loot or permanent caught records.

- Creature creation from hives, summons, splits and boss pieces runs through
  explicit owned requests in `CreatureSpawns`, sharing `SpawnPipeline` execution.
  Existing activation clocks, finite slots, split HP/reward conservation and
  boss multipart geometry remain in their controllers. Repeatable temple trial
  opponents use an arena record adapter; unique story Events remain separate
  progression controllers. The common executor does not introduce ambient
  zone rolls for these encounters.

- Hives are wrecks occupied by a hostile building. `Hives.KINDS`
  owns their HP, sprite, footprint scale and enemy species. Each surface hive
  Hives have 120 HP and spawn one enemy per base 20 s (`Hives.KINDS.intervalMs`,
  scaled by difficulty `hiveIntervalMul`), starting quickly after first entering
  range (`CONFIG.initialDelayMs = 1000 ms` when 0 offspring live), up to four living
  offspring per house. Leaving the area pauses a hive's remaining countdown cleanly
  (capped at `CONFIG.maxTrackedClocks`) rather than wiping progress.
  Surface hives skip cells inside Home and road fragments cleared by Home, even when
  the hive itself sits outside the boundary.
  On Aaarrrggghhh (`HARD`), `EnemySpawns.ambientSpawnStep` also runs a capped
  ambient encounter timer (`ambientSpawnMs` / `ambientSpawnCap`) on open walkable cells.
  Player swings use their ordinary weapon damage and cooldown. Reach is
  measured to the house's body (`bodyCells`, `Hives.meleeReachPadM`), so any
  neighbouring cell, diagonals included, can strike it; with no foe at arm's
  length the auto-melee lane swings at a nearby active hive (`Hives.nearby`).
  Bow, staff and musket fire use the same aim, range, ammunition and projectile
  collision rules against hives as against mobile foes. Friendly damaging shots
  and their blasts can hit the house. Status-only throws pass through it. Damage and
  destruction persist in `save.hives`; zero HP reveals the original repairable
  wreck permanently. Existing children remain after the house falls. Claimed,
  restored and player-owned houses cannot activate. Birth serials are saved so
  a replacement never reuses a defeated creature's ID; these locally timed
  children are not multiplayer-shared world creatures.

- Creeping vines use the shared thorn contact rule: five energy on entry and
  one per second while touching, with flight immunity. They can be chopped
  with the normal axe/wood harvest interaction; clearing a cell is permanent.

- Velox keeps two cells away and grows a visible bramble on the player's cell
  every six seconds. These are ordinary shrubs with thorn contact damage and
  axe/wood harvesting. At most four remain per caster; each disappears after
  thirty seconds even if its caster dies or is caught. Placement uses the vine
  hazard gate, excluding protected ground, roads, water, existing props and
  player structures. Growth is session state, without a saved vine colony.

- A Residential Thief uses the roster's `hitAndRun` contract: after a landed
  player blow, take up to the configured coin amount through the normal purse
  writer, toast the amount actually taken, and record the generated enemy ID
  in `save.enemyRaids`. It flees thereafter, including after reloads. An empty
  purse still spends the one hit; a warded, downed or fully prevented blow
  does not. The ordinary damage/armour path remains the only damage writer.

- Giant reapers belong exclusively to the awakened Old Stones temple challenge,
  never ambient churchyard or building encounters. Visiting the awakened temple
  opens a seven-cell marble platform on floor +1 and pauses the surface. Its
  reaper uses the shared roster's health, damage and attack interval; player
  attacks use equipped gear and incoming damage uses armour mitigation.
  The floor ends at the platform edge. Walking beyond it returns to the surface
  without a reward; entering again starts a fresh trial. Grove temple platforms
  share this fall behavior, except the hidden way, which is walked on the sky
  floor ([floors](floors.md#sky-floor-depth--1)). Awakening remains permanent and winning grants the
  temple gift only once, even after re-entry or reload.
- THE GORGON'S MAZE (`TemplePuzzles` kind `maze`, one of the grove trials
  `TempleLayout.plan` draws): the one maze generator, the cave braid
  (`CaveAreas.mazeBraid` — the dungeon maze reads its lines as walls between
  wide corridors; the trial reads them as one-cell passages, `MAZE_BRAID`),
  drawn off the plan's seed until the walk from the player's corner to the
  golden ladder detours (`MAZE_DETOUR_CELLS`), and MEDUSA (`TRIAL_FOE`; her
  roster row prices, paces and draws her) in the cell farthest from both ends
  (`mazeSeatRank`), stalking a step toward the player
  on her attack cadence and striking when adjacent. Her GAZE is the row's
  `gaze`: the player's facing (`this.aim` — the compass heading, or the way
  the body last stepped or was turned by Q / E without one) within
  `halfAngleDeg` of the line to her, within `cells`, with no wall between
  (`gazeMeets`), lands PETRIFIED on the trial's player: stone for the
  `petrified` row's duration, topped up while the gaze holds, never stacked,
  no step and no blow; the trial draws the body in the row's grey. The trial's
  petrify is trial state, like its health, read off the same row and the same
  one-dose-a-second clock as a surface status.

- Confusing gas scales each `confused` dose with local density: a full
  0.3-density puff applies five seconds; thinner gas applies proportionally less
  but never under the row's three-second floor (`MushroomGas.KINDS.confusion.minDurationMs`),
  denser gas applies longer doses up to the shared 60-second condition cap,
  preserving any longer active confusion.
  A single outdoor puff carries 0.3 mass: natural diffusion and the thin-gas threshold
  limit it to the source and four neighbours, dissipating in about ten seconds
  (at most about twelve seconds of confusion from that puff, since its last thin
  breath still grants the three-second floor). Overlapping or repeated
  puffs can extend exposure; sources can puff again after sixteen seconds. Gas
  spreads to cardinal neighbours and removes thin cells once every two foreground
  seconds. Contact still refreshes conditions each second; rock, masonry and
  intact stronghold walls block it. Every gas cell disappears completely below
  the shared 0.025 density threshold, including sealed rooms and unloaded boundaries. Walls and unloaded
  cells still block diffusion; denser trapped gas remains until it can thin.
  Fields and emitter cooldowns are session-local, separated by depth and paused while that depth is inactive.

- Magenta roadside mushrooms emit healing gas on approach: the shared gas
  field restores one energy per second of contact, capped by maximum energy.
  Harvesting the source stops future bursts. Flat green slicks are ground
  contact surfaces, not pickups: touching their cell applies three seconds of
  poison without shortening a longer dose; flight avoids contact.
  Walking into the cell of a standing dark leafless tree (`dead_tree` look, any
  street or grove) stuns the player for three seconds (`paralysis`) and starts
  the ordinary `confused` dose, which outlasts it. It lands once per entry,
  honours paralysis recovery and flight, and ends when the tree is felled
  (`EnvironmentHazards.CONFIG.deadTree`).
  Dark urns always contain one tier-three magic item. Opening one inflicts
  a ten-energy poison sting once, using the same damage and immunity path as
  stinging plants. It does not add the ordinary minute-long poison condition.

- Poison, Fire, Paralysis and Confusion Paths place seeded geysers on safe
  verges. They use `EnvironmentHazards`' existing warning and eruption cycles:
  poison, paralysis and confusion release their matching gas; fire ignites its
  cell and adjacent suitable ground. Loaded nearby seats retain their clocks;
  eviction restarts them inactive, and other depths never run the surface seats.
  These authored hazards keep the shared safety exclusions and cannot erupt
  beneath a newly placed structure. Gas from successive eruptions can overlap
  in narrow passages as it diffuses and thins. They never enter the ambient crater roll
  or the save, and path-authored seats survive Nexus ambient suppression.

- Mushroom Grove residents are provoked-only (`EnemyHabitats.PROVOKED_ONLY`):
  until provoked they count among `standDown` in `wanderCreatures` — no chase,
  puff or blow, at the player or a neighbour. A player-side or peer blow
  provokes the one struck; picking or starting to chop one of the grove's own
  mushrooms provokes every resident seated in that same zone anchor. The flag
  is session state, so a reload calms the grove. Cave mushrooms stay hostile.

- Spiders use the roster's `web` attack from two to four cells away, after a visible
  wind-up, aimed at the cell occupied when aiming began. The silk travels to
  that fixed cell, then spreads over it. Coming closer than two cells cancels
  a pending shot. It replaces their bite and poison.
- `SpiderWebs` owns the silk flight, cell contact and 24-hour ground lifetime.
  Flight advances by at most 100 ms per frame, preserving its dodge window
  after a stall; saved ground webs still expire in wall time.
  Spider Path also lays permanent seeded ground webs: these use the same
  contact and rendering rules, but never expire or enter the shot-web save list.
  Entering a web paralyzes any body (player, enemy, pet or neighbour) for six
  seconds through the shared paralysis status. Standing there does not refresh
  the hold, and the paralysis row's `hold` rule gives three seconds' recovery
  before another web can take hold. Webs are not consumed by contact.

- Timed followers use `Companions.KINDS` and its shared lifecycle; register
  movement/targeting in `SpriteLayout.CREATURE_BEHAVIOUR` and reuse the pet
  combat lane. Persist contract expiry and any durable health state, not live
  map instances. Test reload, tile replacement and expiry when adding a kind.
- Splitting slimes divide reactively on a blow; the two halves land
  `FOE_SPACING_CELLS` apart, flanking the striker. Only healing and summoning
  abilities use the support cadence; splitting never replaces their normal
  melee attack.
- An elite has a rank, a row of `Combat.ELITE_RANKS`: a plain elite (2×
  HP and damage, 1.5× pace, white circle), possessed (3×, 1.4× an elite's
  pace, red) and ascendant (4×, blue, summons a plain copy of its basic form
  every 5 s into fixed slots through the shared `enemySummon`, replacing the
  row's own support ability); possessed and ascendant are each 5% of
  elites. The rank is rolled off the creature's id when
  `WorldGen.makeCreature` makes a shiny foe, so every player meets the same
  one; bounty follows `powerMul`. Possessed and ascendant bend the space
  around them (rendering.md). A new rank is a row, never a branch
  (`test/node/elite_ranks.test.js`).
- Every player-credited elite kill pays one of the monster row's three
  `eliteDrops`: ordinary elites roll 70% / 20% / 10%, Possessed always give
  the second entry, and Ascendant always give the third. Rank guarantees live
  in `Combat.ELITE_RANKS.dropIndex`. The first kill also banks its memory.
  Equipment targets monster tier + 1 (maximum T7), rounded down to a supported
  slot tier. Fixed items use that tier's chest quantity budget; consumable
  signatures can add one through their row's `qtyBonus`. About half the entries
  come from other categories, including food, seeds, ores and unique relics.
  The 10% slot commonly holds a thematic unique relic, always quantity one.
  Same-tier or weaker equipment and already-carried unique relics become cash
  at half the drop's list price, checked again when a unique is awarded.
  Drops never reroll or climb above the authored tier. Depth and luck do not
  change signature odds or tiers. The ordinary kill bounty is separate.
- Turret damage scales with building tier (+50% per extra tier in
  `Combat.turretShot`), while Shiny Sites double damage and Blessed Sites add 50%
  without granting shop discounts.

- `combat.js` owns foe HP for melee, projectiles and pets. Damage derives from
  `TOOL_DURATION_MS`; tune that or monster HP, not an extra combat multiplier.
  What a weapon or armour piece says of itself (the inventory detail dialog,
  a shop's gear offer) is `Combat.gearStats`, read off `meleeSwingDamage` /
  `shotDamage`, the reach and range resolvers, the cadence readers and
  `armorSlotReduction`; never print a weapon number from a second table.
  Game animals (every wild animal: `SpriteLayout.isGame`) are not enemies or
  projectile targets; released slime pets are never targets.
- Route incoming damage through `Combat.playerDamage` and armour mitigation,
  including per-hit arrow bundles. A shield potion halves the raw blow before
  armour; difficulty multiplies the mitigated blow after armour (Casual 0.5×,
  Aaarrrggghhh 2.5×), and Casual also doubles every foe's attack interval
  (`enemyAttackIntervalMul`, read in `creature_ai.js` `enemyAttackReady`). Armour reduces
  blows rather than increasing maximum energy. Stoneskin adds its consumable
  row's armour bonus to that same pool, including traps, potion blasts and
  ongoing damage packets. Its potion is drunk through the shared timed-buff
  action. Raw and grilled salmon lend both Grip and Stoneskin for the fish
  regeneration duration; each extends the existing buff without stacking its
  strength. A refused meal grants neither effect.
- `Energy.set` is the only runtime energy writer (current-save normalization is exempt).
  Accumulate fractional per-frame gains/losses before banking whole pips.
- A TIMED CONSUMABLE is a `CONSUMABLE_SPEC` row with `buff` (its `Buffs.KINDS`
  row) and `used` (its dialog): app.js `_useTimedBuff` is its one user,
  `Buffs.extend` its one writer (a second dose is banked on the first's end,
  never reset or refused), `TIMED_BUFF_HOOKS` its only side effects. A tome is
  the row's `tome` column (`_readTome`); an "every foe in sight" spell is a
  `CAST_ROWS` row (`_castOnFoes`); the slot guard is `_selectedConsumable`,
  the spend `_spendScroll` / `_consumeSelected`. Never a hand-written handler.
- A WAND is an `items.js` `WAND_SPEC` row: a kept unique relic with charges.
  Each use spends one (`spendWandCharge`); the last starts its rest
  (`WAND_COOLDOWN_MS`, a tome's hour), after which every charge returns at
  once, and a half-used wand keeps its count. The ledger is
  `save.wandCharges[id]`; a torch shortens a rest and the Potion of Time ends
  it. A scroll wand (`of`) has five charges, its scroll's tier plus one, and
  its Cast row (`CONSUMABLE_SPEC[id].wand`) casts that scroll through the
  scroll's own lane with nothing spent (`_castWand`; a method-only scroll
  names its core in `WAND_CASTS`). A cast that finds no target keeps the
  charge. Scrolls a tome channels (raven, thunder) get no wand, and neither
  does the Treasure Map. Mute blocks wands like scrolls.
- Lantern (saved item id `evertorch`) is a T6 timed supply: two hours of blue light, with expiry
  saved through `Buffs.evertorch`. Another extends that expiry. Ordinary
  Torches keep their short, scene-local timer; either flame ignites melee foes.
  Lighting a Torch (first or another) brings every running item cooldown —
  the bite, each resting tome or wand, the throw recovery — closer by the larger of
  5 s or 5% of that timer's own wait (`CONSUMABLE_SPEC.torch`
  `cooldownCutMs` / `cooldownCutFrac`, applied by
  `PlayerTime.shortenItemCooldowns` in `_useTimedBuff`).
  A Starflower held up (`CONSUMABLE_SPEC.starflower`, the `starlight` buff) is a
  torch with the torch's duration and reach derived off its row, in a softer,
  colder light; it has no flame and ignites nothing.
- KNOCKBACK has one owner, `Whirlwinds.impulse` / `pushStep`: a whirlwind's
  contact (surface only; the funnel itself roams GRASS, PITCH and SCHOOL
  cells, or any biome in weather wind) and the T1 Scroll of Wind
  (`CAST_ROWS.wind_scroll`: every foe in reach takes 5 and is blown
  `pushCells` away, at any depth). Either push carries the body the full
  `pushCells` (1.5) over any ground the enemy gate allows — a path, a park,
  past a lawn's edge — stopping only at roads, buildings, private or
  unloaded ground. A push plays out at the depth it began on; a level change
  cancels it.
- THE MOONBEAM (T6 `moonbeam_scroll`, its own `useMoonbeamScroll`): the
  `moonbeam` Buffs row runs eight seconds (a second reading extends it). While
  it runs, `_moonbeamSegment` lays an instant beam `rangeCells` out along the
  facing, cut short at cave rock, and `_tickMoonbeam` burns `dps` a second
  (bypassing armour) into every foe within `widthCells` of it —
  `Combat.beamHits` keeps them all, so it pierces. Held while attacks are
  blocked, under the shadow's truce or while downed; the draw reads the same
  segment.
- LIFESTEAL is one rule, `Combat.lifestealHeal(fraction, dealt, target)`: a
  share of what a blow took, nothing from a `Combat.isUndead` target (the
  roster's `undead` column, inherited through `baseKind`). A bat's row
  `lifesteal` feeds it through `Combat.feed`, past its max (`foeBlowLands`
  and a charmed bat's bite); the Vampire Ring (`UNIQUE_JEWELRY.vampire_ring`,
  `jewelryMeleeLifesteal`) returns 20% of a melee blow as banked whole energy,
  capped at the bar.
- THE METEOR RING (T3, the Fire Elemental's rare elite drop) and THE COMET
  RING (T6, the Fiend's) share one fire, `COMET_AURA`, each `UNIQUE_JEWELRY`
  row's `cometAura`, read by `CometRing` in `comet_ring.js`: while worn, a
  ring of fire round the feet grows with the player's REAL pace —
  the GPS speed lane (`util.js speedGateStep` keeps its last sample;
  `CometRing.gpsPace` reads it, stale after `PACE_STALE_MS`), never the body
  on the map: a stick walk off the fix, the walk home after it and a
  catch-up chase light nothing, and without GPS the ring is an ember.
  `CometRing.shape` turns the smoothed metres-per-second into the disc's
  radius and intensity, an ember at a standstill and a comet's tail at
  `maxMps`. `_tickCometAura` (scene_consumables.js) sets
  every enemy inside alight as the player's kill (`Combat.ignite`, the lit
  torch's call, once a burn interval while the foe stays inside, each dose
  the row's `burnDurationMul` of the burning row's duration banked on the
  burn it carries: the Meteor's third, the Comet's whole) and burns the aura's
  `dps × dt` through `_damageEnemy`; worn together, the Comet's longer burn
  is the one fire (`jewelryCometAura`); the
  wearer and their allies are never targets. Faster than `maxMps` for
  `overspeedMs` running and `CometRing.step` snuffs it: the tick lends the
  `cometSnuffed` Buffs row `snuffedMs` (its chip is the only sign) and the
  fire relights when that ends. The ground disc (render.js) and the warmth on
  the lightmap (`Lighting.KINDS.comet_aura`) read the same state, so the
  edge the player sees is the edge that burns. A sample past
  `CometRing.TELEPORT_MPS` is a GPS jump, never running.
  They are the `equippable` jewelry rows: found, a ring is worn at once; the
  Equip / Unequip button under the inventory bar (`syncEquipButton`, the
  weapons' button) takes it off and puts it on through `Gear.wearJewelry`,
  the one writer of `save.wornJewelry`, which `jewelryWorn` reads. Off, it
  is a plain carried stack with no fire; the choice survives a reload. The
  other unique jewelry works while carried, as before.
- BOOK CLUB LENDING: lifetime Books collected provide one reusable credit
  each. The existing value-ordered tome shelf unlocks one new title every
  three Books; unlocks do not repeat. Each borrowed copy reserves its item
  tier plus two credits. Borrow as many copies as credit and bag capacity
  allow; returning one removes that copy and releases its reserved credit.
  All scholars share `save.scholarLoans`. Older permanent copies stay owned
  outside this ledger. Borrowed copies cannot be sold, bartered, donated or
  burned. The model updates inventory and loans together before one save.
  Returns never reset cooldowns or release resting spell slots; duplicate
  copies share their tome type's cooldown. Lending capacity chooses which
  spells travel with the player; the existing spell-slot gate still controls
  casting. The first tome unlocks before it becomes affordable.
- SPELL SLOTS: each tome rests on its own `cooldownMs` (`save.tomeMagicCd`;
  `TOME_COOLDOWN_MS`, one hour, unless its row names another), and a tome may
  be read while at most the worn amulet's tier of tomes rest (`Gear.spellSlots`
  = 1 + tier). `_tomeWait` is the one gate; nowhere waives it, Home included.
  The amulet is forged like the staff: its tier's gem (`gemForTier`) × tier,
  plus one bar.
- Potion of Flight lasts one minute, timed by the Flight buff. `Conditions.flying`
  skips harmful floor contact (including holes, flames and traps), while gases,
  attacks and existing conditions still affect the flyer. A second dose adds a minute.
  Naturally flying enemies carry `permanentBuffs: ['flight']` on their roster row.
  An `orbit_swoop` flier flies eased legs round its target and swoops every
  few; a row's `movement.erratic` block (the bats, and the hive bee that
  shares the bat's row) lets the orbit turn about (`reverseChance`), spreads
  the advance (`angleSpread`) and bows each leg sideways (`jinkCells`), the
  bow budgeted so the peak pace stays under the row's speed
  (`creature_ai.js` `enemyBatMove`). The bow rides the multiplayer flight
  snapshot as an optional vector; a peer without it flies the leg straight.
  `SpriteLayout.creatureAirborne` inherits that flag for variants and summoned
  wraiths and includes airborne fauna; the same `Conditions.flying` gate covers
  them without saving an infinite potion expiry or showing an infinite countdown.
- Hostile interest checks use `unnoticed` (shadowed or downed); stalking adds
  sight range through `unseen`. SIGHT is `Combat.seesTarget` over
  `Visibility.sightCover`: cave rock (FULL) hides the target outright; PARTIAL
  cover hides it fully too — trees past the sapling art, bushes, hedges, short
  walls and large rocks marked `sightBlocking: true` between them, or the
  target standing IN a CONCEALING cell (a bush, a hedge, a mid-to-large tree)
  while the viewer is not directly adjacent — except within HEARING
  (`Visibility.HEAR_CELLS`, 2 cells), where a foe notices what it cannot see.
  LONG GRASS (`Visibility.grassHide`, the `GRASS_HIDE` bit) is stronger: a
  body standing in it is FULL-hidden from any foe outside that same cell, with
  no hearing exception (`grassHiddenFrom`); picked grass hides no one.
  Ordinary rocks give no cover. The same rules hide actors from the player
  (`Visibility.hidden`: anything behind partial cover, or concealed in a cell
  more than one away, is undrawn and cannot be targeted; scenery goes only
  behind FULL cover); the X-Ray Ring (`Gear.hasXRay`) sees through all but
  FULL cover. Cover cancels an attack wind-up when sight is lost.
- THE LAST SIGHTING: a roster foe remembers where it last saw the player
  (`c._lastSeen`); on losing sight it walks there and searches until
  `LAST_SEEN_MS` after that look, then idles. Guards (`enemyGuardState`) lose
  interest through FULL cover and through PARTIAL cover past hearing, and walk
  back to their seats.
- AMBUSHERS (`isAmbusher`: a roster row's `ambush` — the thief, now also in
  COMMERCIAL ground — or a `Lairs.GROUPS` member's — the hedged lane's runts)
  wait in the nearest concealing cell (`Visibility.concealingCellNear`: a
  garrison's seat moves there, `lurkSeat`; a roamer walks to one near home,
  `lurkSpot`), notice only within hearing until they spring (`ambushSprings`,
  a burst of leaves), and return to the same hide once they give up. A bush or
  hedge with any live foe on its cell wiggles on `LURK_BUSH_BEAT` (render.js
  `Render.foeCells`), the nest bush's wiggle on a quicker beat.
  BUSH AMBUSHERS: a share of the world's wild bushes hold one
  (`Difficulty` `bushAmbushShare`: easy 5%, hard 15%; placement in
  [generation](generation.md)). They are ordinary ambushers whose home is
  their bush, so `lurkSpot` picks it and they return to it.
  THE SNAKE'S HIDE: a row whose `ambush` is `{ hide: 'grass' }` lurks in a
  LONG-GRASS cell instead (`Visibility.grassHide`, the grid's `GRASS_HIDE`
  bit; `concealingCellNear`'s `hide` argument, `ambushHide`). Long grass
  hides nothing from the player, so the snake stays drawn and only the grass's shiver over
  it (`Render.lurkBush`) gives it away; its slow pursuit (under a walk) and
  poisoning bite (its row's `condition`) are the row's, as are its size (the
  coil fills its frame, so the row's `artScale` trims it below its sheet's gremling) and
  a pool thick enough to reach the player and bite. A CLAY POT can hold a
  snake too (interactables.js `potHidesSnake`: one surface clay pot in five,
  on its own stream): the smash rolls the pot's take as ever and seats the
  snake through the chest mimic's reveal ledger (`_revealMimic(o, 'snake')`,
  `save.revealedMimics` records carrying `kind`).
  Traps check `Combat.playerDowned` directly:
  concealment does not stop them. Downed players have no reach and are not hunted.
- A status effect is a row of `Conditions.DEFINITIONS` (poison, burning, a trap's pin): the
  player's condition, a foe's (`Combat.ignite` / `burnTick` read the same row),
  the HUD chip and the body tint all derive from it. Conditions count foreground
  play. THE REPEAT RULE is the row's `repeat` column, applied by ONE helper,
  `Conditions.repeatDose`, for the player (`Conditions.apply`, within its
  one-dose-a-second window) and a foe (`Combat.landStatus`, `poison`,
  `ignite`) alike — never a branch at a call site:
  - no `repeat` (confusion, stun, pin, blind, petrify, frozen and every
    creature-only status): TOP UP — the greater of the time remaining and
    the dose, so a weak hit never shortens a strong one and a repeat refills
    a fading one. A frost aura therefore keeps a body chilled while it
    stands inside and thaws it ten seconds after it leaves.
  - BURNING `{ mode: 'stack' }`: a HIT of fire (a torch blow, an elemental's
    touch, a blast, a Meteor or Comet Ring's dose once a burn interval) banks
    its duration on top of what is left, to the row's 60 s cap; CONTACT with
    fire (lava, a hearth, burning ground, a vent: `stack: false`, the scene's
    `_ignitePlayer` and the foe tick) only lights it, and exposure grows it
    through `advanceBurn`.
  - POISON `{ mode: 'stack', capMul: 2 }`: a repeat banks its dose, never
    past twice the dose just given (and never below what was already left).
  - PARALYSIS `{ mode: 'hold', recoverMs: 3000 }`: nothing lands while it
    runs, nor for three seconds after it ends or is cured — the body gets its
    breath back. The session dose clock records when a row ended; a foe's is
    read off its expired field.
  They do not bank like a repeated timed
  consumable, whose epoch writer is `Buffs.extend` / `extendField`. A new status is a row there, never a timer,
  colour or label of its own. ONE DOSE A SECOND: a status landing again within
  `Conditions.APPLY_DEBOUNCE_MS` of its last landing on the same body is
  ignored (`apply` returns false, nothing stamps), so a gaze, a web walked cell
  by cell or a cloud stood in tops a status up at most once a second.
  PETRIFIED (the gorgon's gaze, the grove temple's maze trial) is the
  paralysis rule in stone grey. BLINDED (a ghost's touch,
  its roster row's `condition`) carries `lightMul`: `Conditions.lightMul`
  halves the base reach before Inner Light upgrade steps (`reachRadiusM`,
  never under one cell), the light ramp's and a carried torch's radius
  (`Lighting.playerLightMul`) and the player's own light levels (the
  profile's ramp `edge` and plateau `lit`, `Lighting.dimSight`) for fifteen
  seconds; the world's ambient floor is untouched.
- Tapping a well within reach clears every harmful condition through
  `Conditions.clearDebuffs`, including burning and a trap's pin. Positive
  buffs survive; the well costs no item or energy and remains reusable.
- Confusion starts from the player's true direction (the way the body faces,
  else the device heading, else the way to the follow target) and a random
  turn direction, then rotates at the condition row's constant `turnRadS` for
  the whole effect, so its onset never jumps; the shown compass starts at its
  real reading and drifts by the same turn. Walking input
  and collisions affect movement only, never this heading. The heading-up map
  follows this spin without sensor smoothing or a dead zone. Its share
  of movement increases linearly with the remaining duration: five seconds
  gives the compass 25% and player intent 75%; ten seconds splits control
  equally; at twenty seconds or more the compass fully takes over. As the
  timer falls, keyboard, stick and GPS steering recover gradually. Collision,
  holds and walking-speed caps still apply. Device headings keep sampling privately; expiry or cure
  restores the latest real heading (or the prior movement and map fallback) and eases
  the body back toward its GPS target at walking pace for at most
  `CONFUSED_RECOVER_MS`; then ordinary following (catch-up ramp, far snap)
  resumes, since walking pace never catches a walking player. Enemy puffs retain their normal duration;
  confusing gas supplies its density-scaled duration to the same condition.
  Mushroom monsters only start and complete a puff shot when the target is at
  least one cell away. Closing that gap cancels the wind-up; their weak melee
  against an already confused target keeps its own close-range rule.
- Melee strikes resolve individually in the combat tick, using the shared scene
  cooldown and a fresh reach/allegiance check each time. They never enter the
  work queue or hold movement. Ordinary work retains priority over auto-melee.
  A live hostile in melee reach pauses automatic fire from the selected ranged
  weapon throughout close combat, including between swings. Close attacks use
  the selected melee weapon, or an owned sword/bare hands while a ranged weapon
  stays selected. Ranged fire resumes when melee reach clears; paused fire spends
  no ammunition or energy, and already launched shots keep flying.
  A player who owns no weapon at all fights bare-handed (`Gear.meleeActive`).
  Manual Unequip clears the active weapon and any unlaunched swing or staff
  charge. Empty hands stop automatic attacks while any weapon remains owned;
  the choice survives reloads and temporary wand expiry. Feeding and catching
  remain available. Explicit Equip or obtaining a new weapon resumes the normal
  equipment flow. Enemies still attack an unarmed player.
- Quicksand uses actual world-foot movement: below 1 m/s the player sinks
  over four foreground seconds; at 1 m/s or faster they rise over two seconds.
  At the hat-tip limit, each full second costs 2 base energy through
  `Combat.incomingDamage` / `Combat.playerDamage`, including armour, difficulty
  and protection. Leaving, flight, support, death or changing floors resets
  exposure. Offline time and teleports add no exposure.
- Death cancels current work without completion or refund, clears the swing and
  staff charge, and blocks new melee and ranged attacks. Revival does not resume
  the cancelled job. Already launched projectiles continue their flight.
- Eating a raw mushroom applies three seconds of confusion through the shared
  condition, preserving any longer confusion already active.
- A poisonberry (wild teal-berried bush, forest and wetland) is the same
  `CONSUMABLE_SPEC` condition lane: eaten, the player takes `poison`; offered
  to an enemy or a pet (`feedsFoe`), that creature takes it through
  `Combat.poison`, the Poison Flask's call. The berry is spent either way.
- A stinging wild plant (`WILDPLANT_RULES` `sting`: the nettle, 7 energy,
  "Ouch!") hurts as it is picked: a bare-handed blow through
  `Combat.playerDamage` with no armour, so mode and the damage shield apply.
- Job costs use `spendEnergy`; passive restoration pauses while `working`
  (work wheel or rest hold). Walking drains and enemy blows are not jobs.
  Tool jobs share one tier curve (`toolEnergyExpected`); a repair costs three
  times it (`effectiveRepairCost`), charged once in `_runRepairAnimation`.
  Surface heat above 28°C doubles only tapped/cell work before that Energy
  spend; silent combat drains retain their ordinary cost. The `work`
  (Hardworking) `Buffs.KINDS` row cancels the multiplier while active. Surface
  water entry at or below 0°C applies the shared `frozen` condition row.
- A wild animal can be `hidden` the way a shiny one is: still and unseen
  until the feet reach a neighbouring cell (`HiddenObjects`, remembered in
  `save.hiddenDiscoveries`). A Grassy Lane hides one such pet in its grass
  ([generation](generation.md)); `hidden` wins over a kind's own stealth.
- `Pets` owns individual pet records in `save.released` (`pet: true`), including
  carried animals. Every animal and enemy has a FAVOURITE (`favouriteItems`,
  items.js: an animal's `ANIMAL_FOOD`, else an enemy's roster-tier gem from
  `GEM_DEPOSITS`, never typed per row); the Potion of Taming (T7, loot only;
  thrown, a minute of charm) is every one's favourite too
  (`UNIVERSAL_FAVOURITE`, read in `animalLikesFood`). The Sugar Potion (T2,
  two berries at a workshop) is the cheap half: offered, thrown or set out, it lands
  the `calm` status (`Combat.calm`, animals only); setting it out draws in
  every nearby wild animal, including species that give no produce. Owned
  pets, summoned allies, foes and neighbours are excluded. The animal does not
  bolt, flee a blow or run from the net while it holds. A golden berry
  (`CONSUMABLE_SPEC.goldenberry.charmsFoe`) offered to an enemy lands the
  `charm` status through `Combat.applyCharm` for `charmFeedMs`: a minute less
  the kind's tier squared in seconds (a runt 59 s, a T3 goblin 51 s, never
  below zero); a wild animal takes the calm of the same length. A charmed body
  reads as calm (`Combat.isCalm`), so it does not flee the net either. Giving a wild one its favourite starts
  a catch attempt (`Pets.catchMs`: current HP at the net's tool rate)
  while it flees for the edge of reach (you may walk after it: the catch
  wheel, unlike a work wheel, does not root the body); no attack runs and it is no one's
  enemy until the attempt ends. A refused item is never consumed. Story foes
  and `untameable` kinds (the crow: hunted for its feather, never a pet; old
  saves drop a kept one) are not catchable (`Pets.catchable`). Only one pet per species, including
  baby/shiny variants. Every wild animal is GAME unless its row opts out
  (`SpriteLayout.isGame`: not a foe, an ally, a companion kind, the villager,
  the story's dragon, or a kind whose hunt would drop nothing — the butterfly
  and the sea turtle): a tap with nothing or a non-food in hand hunts it on
  the net wheel, its favourite in hand catches it, plant produce feeds a
  producer, and other food is refused. A hunt pays the row's `drop` (deer,
  chicken, cow, pig, sheep and horse: meat; rabbit: pelt; crow: feather), and
  every game kind has one — livestock fed its favourite is caught alive instead. A
  roster kind is never game: it is fought, or (the crab, the gull, the raven)
  caught.
  Use `Pets.carry/deploy/release`, never inventory stacks or id prefixes, for
  ownership. Stats, tint, accessories, growth and recovery stay on that record.
  Pet shops sell accessories. Eggs hatch wild babies that use the same gate.
  PetNip is accepted by every owned pet through `Pets.likes/feed`, but cannot
  catch wildlife. Its item `petFood.maxHp` permanently adds to the individual's
  saved HP bonus and fills that new capacity without healing old wounds or
  interrupting knockout recovery. It does not count as a favourite meal.
  Pigs and sheep are ordinary catchable livestock: potatoes catch a pig and
  cress catches a sheep. Producer meals yield a mushroom or wool respectively,
  using the shared animal-production cooldown. Both yield meat when hunted.
  Half of baby chickens use the Chick body, chosen from their original ID so
  capture and reload retain the appearance. Growth restores the adult chicken
  body; the alternate does not create a second chicken ownership slot.
  Feeding a shiny chicken yields a separate Shiny Egg stack. After 500 m of
  real GPS walking, it hatches a non-shiny green dragon baby; its favourite
  food is meat. Regular eggs still hatch shiny domestic babies. Each egg type
  incubates one egg at a time, with independent saved distance and GPS sessions;
  hatching or losing one type never spends the other's progress.
- Magic Shop brewing uses `BREW_RECIPES` in items.js. Each batch consumes the
  recipe's ingredients and fixed coin fee for one potion. Finding its output in
  the wild unlocks a recipe through `homeRecipeLocked`; buying or brewing never
  unlocks one. Antidote, Hardworking, Grip, Healing, Stoneskin, Blight, Shielding,
  Shrinking and Protection are brewable; Revival and Resurrection remain unbrewable.
  Healing uses berries and onions; Blight uses Marigolds and Meat;
  Shielding uses Starflowers and Milk; Protection uses Bitterleaf and Purelace. Shrinking
  uses two Mango and four coins, an intentional exception to same-tier inputs
  and the otherwise conservative recipe economics. Sugar Potion retains its
  workshop recipe. Growth Powder is crafted at a workshop from three Nettles
  and five Long Grass after finding the powder in the wild. The roadside flora
  make two more workshop powders the same way: Psychosis from Lyepetal
  and Bitterleaf, Sleep from Radiflor and Purelace. Brewing does not change potion effects.
- Home light and ward retain `HOME_R` and surface-only `homeWorldPos()`.
  Home rest uses `isRestingAtHome`: the player's owned Home building cells
  and their four edge-sharing neighbours, never corner-only contact. Ownership
  is checked across tile seams; other houses and caves do not qualify.
  Campfires use `FIRE_REST_R`. Home wards steer enemies away from Home and suppress bites.
  Do not merge this with campfires' refused-target-cell ward, which would trap
  enemies inside Home's ring. Campfires burn for 24 real hours, including offline
  time (`Campfires.active`, saved `litAt`). After expiry their smoking pits give
  no rest, ward, light or burning contact. One Wood relights a smoking pit
  for another day. Flint starts a new fire on clear ground.
- Explosive barrels arm on tap with a saved five-second foreground fuse.
  They flash and show a countdown, then become permanently spent. The blast
  deals 20 base damage within one cell (a circle), applies six seconds of
  burning and ignites the whole 3×3 square of eligible ground cells around
  the barrel, corners included, for ten seconds. It reuses normal damage,
  immunity, ground-fire and explosion effects; unloaded floors pause the fuse.
- Fire slimes resist burning and fireball damage through their roster row. Each accepted cell
  exit lights the cell left behind through `GroundFire`, including while
  wandering or retreating. The occupied destination stays unlit until they
  leave it. These flames use normal ground-fire duration, spread and fuel
  rules, and can relight expired cells. Fire immunity also permits crossing
  burning ground and campfire hearths without fire avoidance.
- A lit campfire's hearth (`FIRE_TOUCH_CELLS`, where it sets a body burning) is
  fire to susceptible grounded movers — enemies, lair guards, pets, fauna and
  NPCs — through the same `fireStepAllowed` that holds bodies out of burning
  ground: no step or hop enters it, a body already in it may walk out, and a
  chasing foe sidesteps around it when a jog fits. This is separate from the
  warmth-ring ward (`FIRE_REST_R`), which turns back only entry-level kinds.
- Home rest adds an expected 0.1 energy per second per current luxury point
  to the base full-bar-in-50-seconds rate. `Furniture.restBonus` random-rounds
  each elapsed interval (floor plus a fractional Bernoulli draw); base healing
  retains its fractional bank. Both pass through `_accrueRestEnergy` and
  `Energy.set`. Work/settling pauses, the energy cap, hard-mode quarter-bar
  revival and independent campfire recovery keep their existing rules.
  Before moving into a house, a downed hard-mode player can revive within
  one cell of the opening bed at their starting GPS location. After move-in,
  Home takes over that role.
  Luxury milestones at 4/16/36/64/100 each bank one real memory once per save,
  with the normal immediate full heal and lifetime story progression. Pickup
  cannot remove or repeat an earned memory.
- A housed neighbour's luxury also determines their help (`NPCBenefits`).
  WHAT they give is their role's; HOW MUCH is the home's luxury through one
  reward ladder, `NPCBenefits.rewardSize`: nothing from a bare home, one
  from the first luxury point, one more at each rung of `REWARD_STEPS`
  (4, 12, 20 and 28), so five at most.
  Tilly waters dry, immature surface crops within 15 cells of her house for
  one minute per luxury point, followed by an hour's rest. She walks to a crop
  or a cardinal neighbour through the NPC spawn gate and shared character
  movement sweep; blocked crops are skipped, and she walks home afterwards.
  Only foreground simulation waters crops: loading a save never backfills work.
  Tilly's loaded-home chores continue beyond the player's normal 12-cell
  creature simulation bubble, so she can reach the full crop radius and return
  while the player stays home; other distant creatures remain frozen.
  Actual watering records today's UTC date so talking to Tilly or visiting her
  house can report, “Hey, I watered your crops today.” A housed scout
  (Wayfinder, Fieldwalker…) gives directions instead of a gift
  (`NPCBenefits.directions`): a ladder-sized set of new sightings every day,
  never one pointed at before while any remain, pinned for the UTC day on the
  first talk, each marking the rim; the story's line for a scout is a page
  after them, never instead. Other housed neighbours offer daily gifts on a
  visit or conversation: Bryn gives Wood, Maud Apples, Edda Flowers, Orrin
  Rock, Cobb the miner Torches, and other residents Berries, a ladder-sized
  count each day.
  Gifts reset by UTC day without accumulating missed days. A partly full bag
  retains today's uncollected portion; successful collection fixes today's
  allowance so furniture changes cannot repeat a gift.
- A night's rest is `Rest.sleep` (`src/rest.js`), the one routine behind the
  Quilted Cot and the Inn: all missing energy at once through `Energy.set`,
  then `Rest.PASS_MS` (four hours) of the world's clocks passed, then no bed
  anywhere until `Rest.COOLDOWN_MS` (four hours) has run, on `save.restedAt`;
  `Rest.waitMs` is the one gate and both refuse on it. The hours move a watered
  crop's stamp and advance it one stage if its hold has run (as the growth tick
  would; a slower crop only comes closer), age planted trees, fruit picks and
  cleared grass, bring the bite gate closer and age every `save.tomeMagicCd`
  deadline; nothing else, so a
  potion drunk before bed keeps its clock. The scene's half (`_afterRest`) pops
  the gain and re-seats live planted trees. The cot is a workshop recipe
  (seven wood, `known` from the start) that works only on an owned Home
  building cell and refuses the gate, `_zeroEnergyLocked()` and full energy,
  both before sleeping and when the shared sleep fade commits. The Inn is the
  same night for coin (`Macros.innRest`, the Healing potion's coins per energy
  × `INN_RATE`) with no ledger of its own. The Potion of Time clears the gate
  with the other action gates. Washing Tub clears only `Conditions` debuffs;
  buffs, energy, food cooldown and terrain remain unchanged.
- Home is `save.starterShopId`. A new player earns it by repairing a wreck.
  Its ward, interior, rest and firepit begin at move-in. The firepit stands
  on open ground at the front door, including when the player occupies the
  doorstep. A blocked entrance uses the nearest suitable cell along the
  exterior. The firepit keeps its saved cell when the doorway faces a nearby road.
  Home's footing sweep (`clearHomeFooting`) removes generated objects and
  wild plants whose footprint touches the doorstep 3×3 or the pit, and any
  tree up to `HomeArea.FIREPIT_CANOPY_CELLS` due south of the pit, whose
  canopy would stand over the fire; saved and player-owned things stay.
  This step-over prop sits at its cell centre, with its ring, fire, smoke and
  step-up footprint sharing that anchor. Existing rings keep their saved cell
  and any surface fire there retains its burn time.
  A mapped wreck keeps its footprint. A provisioned wreck receives a
  `HomeArea.HOUSE` footprint on open ground, limited to its own cell if a
  neighbour is blocked. `_stampHomeFootprint` gives it owned building cells,
  a ring and a doorway for rendering, taps and interior checks (`homeInside`).
  Moving Home can adopt a nearby building or use a clear 2×2 site.
  `clearHomeFooting` clears incidental clutter while preserving
  neighbouring buildings and saved furniture; moving Home leaves furniture
  at its saved world cells and recomputes its indoor membership.


Tests: `combat`, `armor`, `energy_int`, `downed_pursuit`, `rest_work`, `home_ward`,
`pet_pickup`.

## Boss encounters

- Every boss fight is one routine: a row of `BossEncounters.KINDS`
  (`src/boss_encounters.js`) — today the citadel's garrison and the serpent a
  Serpent Idol raises. A trigger starts a record (`start`, kept in the kind's
  `store` on the save); it is live for the row's `durationMs` of wall time.
- An active Citadel battle wakes at full strength (bypassing empty occupancy
  rolls) and seats its challengers along walkable viewport-edge ground around
  the player (`Lairs.seatViewportEdgeCell`) rather than locking them inside the
  building footprint, immediately provoked toward the player.
- A citadel's garrison wakes only once its Fight is accepted, and its guards
  (`castle` set) skip the keep's quiet notice ring: `Lairs.guardState` hunts
  the player anywhere within `LAIR_LEASH_CELLS` of the keep's walls, so the
  garrison pours out of the keep at once.
- Any lair guard struck by the player's side (`_damageEnemy`) is set hunting
  wherever its notice ring is, so a ranged blow is answered; the leash still
  ends the chase.
- It RESETS — the foes despawn, their defeats are forgotten, and the trigger
  can be used again later — when its clock runs out, or when the player who
  started it (`own`) goes down or leaves its floor (`abandon`). A battle
  adopted from another player (multiplayer) is not theirs to end. The scene
  side is `_tickBossEncounters` (`src/scene_boss.js`), every frame; each live
  fight shows its clock as a status-row chip.
- WINNING spends the trigger for good: a citadel is claimed; the idol is
  consumed and leaves a boss chest of the serpent's tier (`chestThemeFor` →
  the `boss` theme: equipment or a unique relic), kept as `save.bossChests`
  until opened. The chest is plain — no `name`, no `poiClass` — so it carries
  no map label and is never a point of interest.
- THE SERPENT LADDER: one serpent per material tier, a row of
  `EnemyRoster.SERPENT_TIERS` (tier, material, coil hp, bite, pace, and the
  `palette` that recolours the one parts atlas at load) expanded into three
  roster rows a rung (`EnemyRoster.serpentKind(tier, part)`: `bossPart` head /
  coil / tail, `boss: 'serpent'`). Each rung has its idol (`items.js
  SERPENT_IDOLS`, `<material>_serpent_idol`, `bossTier`): the fight record's
  `tier` is the idol's, the chest left is that tier, and the multiplayer feed
  carries it. The Wood serpent is the original tuning (ten-hp coils biting for
  four at 3.9 m/s); every rung up is tougher, harder-biting and faster. The
  idols are ordinary magic finds kept scarce by `dropWeight` and off every
  shelf, barter list and fort reel by `findOnly`; the Wood idol is also the
  road ladder's fifth prize, alone (`Trail.FIXED_PRIZES`). A save from before
  the ladder holding `serpent_idol` is rewritten to the Wood one
  (`save.js migrateSave`). `tools/build_serpent_idol_icons.cjs` paints the
  idol icons from the same palettes.
- THE SERPENT: one creature per piece, moved and biting only by its
  encounter's tick, never `rosterEnemyMove`. The head snakes about the player
  within the row's `leashCells`, cycling through eight seconds each of
  viewport roaming, circling the player, and charging through the player's
  position. Charges use 1.6 times the rung's pace and commit to a target that
  the player can dodge. The saved encounter clock preserves the phase across
  reloads; shared copies follow the owner's poses. Coils and tail follow its
  trail, spaced one display pixel closer than 0.55 cells at the standard cell
  scale. Trail samples accumulate distance from a fixed anchor while the live
  head moves, so turns remain in the path at every frame rate. Each coil
  touching the player bites for the row's `dmg` once a `damageIntervalSeconds`
  through `foeBlowLands`. Coils and the HEAD can be struck (only the tail tip
  is `untargetable`, read by `Combat.isConcealed`); a slain coil shortens it.
  The head's fall is not a kill: `_damageEnemy` offers a felled piece to
  `_bossPieceFelled` before `resolveDefeat`, which marks the head `_beaten`
  (concealed from every further strike, never caught, never announced) and
  halves the serpent's pace (`KINDS.serpent.headBeatenSpeedMul`) for the rest
  of the fight; the record's `headBeaten` restores it on a reload. With only
  the head and tail left it dies. Body and gait numbers are the
  `KINDS.serpent` row. An idol cannot be raised on the Major-and-Medium road
  group's kerb or junctions.
- THE SERPENT'S DRAW ORDER (`Render.sortWorldDepth`): each piece takes its own
  ground slot against the world, but a run of one chain's pieces with nothing
  between them is laid head-most on top (the head over the first coil, each
  coil over the one behind it, the tail beneath), whichever way it heads.
- SHARED: once one player starts a boss fight, every nearby player is in it.
  A citadel battle travels as `battle` frames (below). A serpent's starter
  drives its head and sends the pose as `boss` frames every `feedMs`; a
  nearby player adopts the fight (`_adoptSerpent`: same key, start and piece
  ids, `own: false`) and their copy follows the feed, while its coils, trail
  and bites run on their device. The scene registers each chain's one host tile
  entry, so frame-time piece gathering follows the bounded chain instead of
  scanning the tile cache. The coils are shared enemies only while a save holds
  the fight live (`EnemySpawns.isSharedId`), so hits and kills land on every
  copy. Every player who sees it die gets their own hoard; only the
  starter's idol is spent. When the feed has been silent for `staleMs` (the
  starter won, reset or walked away) the adopted copy resets.

Tests: `boss_encounters`, `castle_quest_flow`, `lairs`, `trail`, server `test.js`.

## Shared enemies (multiplayer)

- Nearby players fight the same enemies: `src/multiplayer.js` sends this
  client's own-side damage (`Combat.isSharedHit`: player, pet, charmed ally,
  the player's claimed turrets) as a fraction of the foe's max HP. With an
  upgraded relay, one nearby client publishes environmental and enemy-on-enemy
  damage too; other copies gate those replicated blows before HP or combat
  side effects. Own-side hits remain independent on every client. Kills carry
  an authoritative `k: 1`. Each client still runs its own enemy AI.
  World-derived enemies use `enemyMovementRandom`
  for movement decisions: enemy ID plus independent named decision counters
  seed idle headings, avoidance, roadside jitter, retreat, psychosis, bat
  flights and burrowing. Unrelated RNG calls and other creatures cannot alter
  those choices. Counters advance at the existing decision points and restart
  when a creature is recreated; different targets, terrain, simulation timing
  or frozen intervals can still diverge. Private creatures retain their RNG.
  The wire protocol lives atop `server/index.js`. Browser and relay share
  snapshot fields, limits and validation in `src/enemy_protocol.js`; bat flight
  includes the optional `jx`/`jy` bow vector as well as its endpoints.
- Event-driven synchronization is negotiated with `enemySync: 1` in hello,
  welcome and peer presence. The lowest eligible capable relay ID in the
  enemy's simulation range publishes its state; castle candidates must share
  the battle. A publisher's hit includes position, HP, target and movement
  state. A hit from another client queues a publisher reply. Existing `seen`
  requests obtain live snapshots as well as deaths, including after joining,
  reconnecting/resuming and loading a tile. There is no added position
  heartbeat. The repeated seen scan also repairs missed replies.
- Upgraded hits carry a page-session origin and cumulative normalized damage
  total, scoped to depth, enemy ID and castle battle generation. Receivers
  apply only unseen damage, so retries and reordering do not multiply blows.
  Snapshot vectors preserve damage not yet observed by the publisher, including
  simultaneous local strikes. Unacknowledged own evidence retries with bounded
  pacing; ledgers survive reconnect and ordinary tile recreation. HP and
  position snapshots require the current publisher, life and a newer sequence;
  they cannot resurrect a defeated enemy. Peer kills still use the ordinary
  defeat path and assist rules.
- Positions and movement endpoints use absolute world pixels; movement timers
  use relative durations. Snapshots include deterministic decision counters,
  hop timing, bat flight, lunge and burrow phases. Errors within 0.1 cell are
  tolerated; larger corrections blend over 400 ms, with errors above three
  cells corrected at once when the destination is safe. Local loaded-terrain
  and creature movement checks can refuse a correction. Corrections do not
  create traversed-path damage or traps.
- `damage` carries cumulative retries and world blows so legacy clients do
  not apply those as repeated own-side deltas. A relay without the capability
  retains the previous own-side-only protocol. Full synchronization requires
  upgraded clients and relay. Evidence, pending replies and snapshots are
  bounded; an oversized complete damage vector suppresses the snapshot rather
  than sending a partial vector that could double-count damage. See the client
  shared `EnemyProtocol` constants and cleaner for wire limits.
- A received hit is source `Combat.PEER_SOURCE`: it goes through
  `_damageEnemy` with `exact` damage (no armour or potion shield twice), shows
  its number, never splits a slime and is never sent on. A peer's kill goes
  through `resolveDefeat`, which marks it in `save.caught` and pays nothing,
  unless this client's own side hit it within `Multiplayer.ASSIST_MS`
  (`Multiplayer.assisted`): an assist spawns the kill's loot here too (coin,
  drop, elite or treasure roll) but no ledger credit — `KILL_LEDGERS` hear
  only of own kills, so `Macros.slainByPlayer` stays false.
- Only world-shared creatures take part (`EnemySpawns.isSharedId`): a positive
  mark stamped where world-derived creatures are made, including authored
  cave encounters and bone-gallery guards. Client and relay ID validation
  accepts their persistent delimiters so saved defeats retain their identities.
  Clock-, random- or serial-minted creatures (ghosts, fished slimes, pest deer, guild foes, dev
  spawns and story encounters) stay local. Splitting species stay local in
  full, including the original body, which represents just one private half
  after splitting. A citadel guard is shared only while the asking save's
  battle for its castle is live
  (`isSharedId(c, save)`), because its defeat expires with the battle.
- Late arrivals learn deaths through `seen` → `dead`. Loaded shared enemies,
  including hidden garrisons, are announced in batches of 32 at most once a
  second and retried after ten seconds. Oldest announcements go first, so
  large groups finish and already connected players meeting later reconcile.
  Changing depth resets the scan. A peer whose `save.caught` holds an ID
  answers everyone near after a jitter; duplicate suppression includes depth.
- A hit received before its tile loads or while another depth is active waits
  up to 30 seconds; an authoritative death waits up to five minutes. The
  connection keeps at most 512 deferred enemy records. On loading, the shared
  creature predicate is checked before applying anything; private and tame
  bodies are never affected. Repeated scans recover deaths after these limits.
- Damage and kill frames share a rolling 12-frame-per-second client budget.
  Burst kills take priority and queue until sent. All enemy channels, including
  battle and targeting announcements, also share a rolling 20-frame budget.
  The relay allows 20 enemy frames per second, 32 IDs per seen/dead frame,
  and a bounded 4096-byte payload, enough for a full batch of its longest
  legal IDs.
- Castle battles are shared. A live battle is broadcast as `battle` (castle
  key and start) at once and every `Multiplayer.BATTLE_MS`; a nearby save
  with no battle there and the castle unclaimed adopts the SAME start
  (`Houses.adoptCitadelBattle`; the key must pass `Houses.isCitadelKey`), and
  two starts merge to the earlier. One start means one deadline, so every
  participant's `_expireCitadelBattles` undoes the guards' deaths at the same
  wall-clock instant. A guard's hit, kill or `dead` answer moves only between
  players whose last battle frames name the same start
  (`Multiplayer.battleShared`), which also keeps a save that has claimed the
  castle (and so kept its guards dead) from killing another player's guards.
- The claim stays per save: `resolveDefeat` asks `_checkCitadelClaims` for
  every fallen garrison guard, a peer's kill included, so each participant who
  sees every guard down during its live battle claims the castle in its own
  save. The claim is a fact about the castle, not kill credit: no
  `KILL_LEDGERS` row hears of a peer's kill.
- Shared targeting: every device simulates every enemy, so a shared foe picks
  the same player on all of them (`Multiplayer.enemyTarget`). Candidates are
  the local player and nearby peers at the same depth, inside the foe's sight
  (its row's `visionCells`, capped at the sim bubble, less the player's
  published gear cut `v`) and with no `TARGET_FLAGS` bit set (downed, hidden —
  the scene's `isUnnoticed` lane, in the kerb buffer, inside Home's or a
  claimed castle's ward ring, by a campfire). The nearest wins; candidates
  within `TARGET_TIE_CELLS` of it tie and the lowest relay id takes it
  (`pickTarget`). A held target stays until it stops being a candidate (with
  `TARGET_KEEP_CELLS` of sight slack) or another is nearer by more than
  `TARGET_STICKY_CELLS`. Offline, alone, or for an unshared foe the rule
  returns null and today's single-player logic runs unchanged.
- A pick or switch is announced as `aggro` (≤ `AGGRO_MAX_PER_S`); receivers
  adopt it, and hold it until that player stops being a candidate. Two
  announcements for one foe inside `AGGRO_TIE_MS` resolve to the lower pid;
  later ones replace earlier ones.
- A foe whose target is a peer rides the `npcTarget` lane with a peer body:
  it stalks the peer's last fix, a garrison measures `guardState` from the
  peer, and the local kerb does not turn it. `rosterEnemyAttack` hands a peer
  body to `peerFeint` before anything else, so the copy only faces and swings:
  no damage, condition, theft, shot, web, trap or blast happens on this
  device. The peer's own device runs the same foe at them through
  `Combat.playerDamage` as ever. Position corrections arrive on damage and
  snapshot requests; movement between those events remains local.
- Presence frames publish `e` (energy over `Energy.maxEnergy`), `g`
  (`TARGET_FLAGS`) and `v`. A peer below full energy wears the enemy health
  bar (`_drawEnemyHealthBar`) under its name tag; at full it shows none.

- Zone encounter groups share their highest observed party-size input through
  repeated `group` frames (`EnemyHabitats.scaleEncounters`; limits and stickiness
  in [generation](generation.md)). Given the same generated tile, devices with
  different nearby-player counts converge on the same deterministic extras
  and elite upgrades. Groups scale only after the tile's base spawn finishes.
  Hits or deaths for an extra not made yet wait in the bounded deferred queue;
  scaling runs before that queue is applied. Repeated count announcements
  recover missed messages, while a live group's count never shrinks.

Tests: `multiplayer_hits`, `multiplayer_shared`, `multiplayer_state_sync`,
`multiplayer_damage_routes`, `enemy_movement_determinism`, `server/test.js`.
Measurements: `tools/multiplayer-drift.js`, `tools/multiplayer-health-drift.js`
and `tools/multiplayer-sync-drift.js` (controlled headless fixtures, not browser
or production-network performance).
