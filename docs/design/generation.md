# Generation, saves and spawn precedence

Detail doc for world generation, saves and placement precedence. The root
`CLAUDE.md` owns the overview; read this before changing generation, spawn
access or tile lifecycle mechanics.

## Surface rocks

- After zone and scenic dressing, `assignSurfaceBoulder` selects roughly one
  eighth of plain natural mineral rocks from their stable ids. Boulders retain
  their mining identity and yield. Ore, gem deposits, cave rocks, roadside rocks
  and connected zone walls are excluded from this size selection. Selected
  rocks carry `sightBlocking: true`; ordinary stones stay small and leave sight
  clear. Shared rocks use neutral grey material artwork, with authored zone signatures
  and optional zone tints for the supported places.

## Habitat populations

- `RareEncounters` owns the additional named rare monsters independently of
  ambient density. Rare visits roll 60% and the rows that were
  uncommon or present roll 90% (doubled twice from 15/35/60, capped at 90%: no
  encounter is ever certain); each
  species has at most one seat per area visit. Dragons
  each roll independently on L7. These are per-save visit encounters and are never
  broadcast as shared world IDs. Their roster rows have no generic surface/cave pool.
- Only the player entering a loaded area starts a visit. Area identity follows the
  Nexus anchor, road section (or 16-cell fallback), residual 16-cell terrain block,
  or cave habitat region and exact floor. A new visit requires leaving for 30 seconds
  of active simulation and moving eight cells away or changing floor. The save
  retains rolls, seats, visit counters, departure progress and behavior clocks;
  reloads and tile eviction never give a second draw. Defeat/capture IDs remain final
  within the visit. Pets are exempt from encounter departure and time visibility.
- Rare seats use the shared spawn gate, exact owner, water restrictions and
  occupancy. Home bands and the Home fauna circle never hide a rare encounter
  (`EnemySpawns.creatureHomeAllows`): it is a once-per-visit event, so the safe
  area made it unseeable for a player who stays near Home. A seat is sought 3-8
  cells from the entry point first, then ring by ring over the whole area across
  the loaded 3x3 tiles, as a search budgeted per tick; only when no cell of the
  area is eligible does the visit end without its monster.
- Water rows (`water: true`: Dire Toad, Tidal Force, Leviathan, Locylady) seat
  only in water, and also own the water within three cells of
  their area. A reef, cove or causeway maps the beach or road;
  the water beside it belongs to the plain water owner, so without that
  shoreline reach Leviathan had no seat on the Kelowna fixtures. The spawn gate
  still keeps every seat off open water. Fungusaur seats on land in wetland or a
  Mushroom Grove (mapped wetland is Excluded ground, so the groves carry it) and
  `rareBehaviour.swims` lets it cross water without being seated there. Night-only Nighthops and rainy Spectrus also need
  their live weather/time condition; those gates never reroll a visit. Hidden Dire
  Toads and Sproutlings use the ordinary adjacent-reveal mechanism.
- Goldenberry harvesting on Berry Lane rolls a separate 15% trigger once per bush
  per visit. Up to four nearby plain shrubs or already-picked berry remnants become
  Thorn Balls, using their actual seats and keeping all other placement exclusions.
  The transformed shrubs become chopped; fresh fruit-bearing bushes remain intact.

- Selected wildlife uses the live per-area density table: Sheep occur only in
  ordinary Grass and pigs only in Wetland, each at 2 per 1,000 eligible cells.
  Rare Owlbears occur on Old Growth Paths at 0.5 per 1,000 eligible cells;
  Horned Sheep occur in Strip Mine Nexus areas at 3 per 1,000 eligible cells.
  Existing residents retain their rates. The two new enemies have no ordinary
  landcover or cave pool; all four species use normal ownership and placement gates.
- `SpawnPipeline.ownerAt` resolves the most-specific existing owner: Nexus or
  road coverage removes cells from basic terrain. One exception: a road theme
  with no fauna rows takes the fauna rows of the land underneath, cell by cell
  (`HabitatSpawns.densityRows`); its own enemy rows stand. Otherwise empty or
  incomplete owner tables mean no ambient inhabitants, never fallback to the
  underlying terrain.
  Existing Home/protected coverage and deterministic overlap decisions remain
  authoritative. A corridor owns its full area, including empty furniture gaps.
- `HabitatSpawns.DENSITY_ROWS` declares independent fauna/enemy probabilities per
  1,000 eligible owned cells. `SHORE_ENEMY_ROWS` adds the residual Sand beach
  crab bonus; Water owns its aquatic row. Species are table rows, not a draw from a global tile
  allowance. `SpawnPipeline.roll` hashes owner, category, species and cell; adding
  area elsewhere cannot increase another owner's population. A preview uses its
  actual cells; `habitatTileAreaScale` no longer changes ambient populations.
- Approved surface tuning gives fauna three times the former zone total,
  concentrated on each zone's retained residents, and doubles existing enemy
  densities. Rare added signatures use a final 0.5 per 1,000 eligible cells.
  `SIGNATURE_ENEMIES` identifies each terrain, Nexus, road and park character's
  signature; authored-only signatures retain their encounter count. A park
  character replaces only the residual Park signature, never adding a second
  allowance or reaching through road/Nexus coverage. Mini Slime, Moss Slime and
  Sand Skeleton are explicitly active again for these signature rows; other
  retired variants remain retired. Signature-only reactivations stay out of legacy
  generic pool replay. Declared signature enemies preserve the normal Home bands
  through their final boundary; beyond that boundary, explicit signatures may
  exceed the ordinary surface tier cap while retaining species minimum distance
  and time gates. Undeclared creatures and ordinary guards do not gain this
  permission. Sand's Giant Crab signature is 0.5, plus
  0.98 on beach cells, folded into one roll/identity. Water's Jellyfish row is
  0.5, replacing the old water-only shoreline allowance.
- Apply geographic/class gates, physical terrain and species exclusions before
  the rate roll. Farm/Orchard source interiors remain excluded; only the existing
  outer two-cell rim can be eligible. A refused candidate is not relocated or
  replenished elsewhere. Water source footprints use the same outer two-cell
  Chebyshev rim: interiors remain excluded, adjoining polygons are unioned,
  and tile seams or later paint do not create edges. Buffered source bank proof
  is retained in `waterEdges` through generated-tile caches and grid clones;
  a verified bank outside the loaded tile can host its edge inhabitants.
  Loaded live terrain supersedes bank proof, while generated ponds must still
  demonstrate a physical edge. Access and building
  exclusions still win. Only aquatic rows may occupy eligible water; ordinary
  inhabitants stay on dry land. Jellyfish retain their bank-adjacency rule.
  Residual water owns its explicit aquatic edge rows; it does not borrow a
  neighbouring road or Nexus table. Nexus aquatic rows use their own water cells.
- Fauna, enemies and rare monsters may share passable static interactables.
  Solid blockers (placed rocks and pushable blocks), cave walls and other
  impassable terrain remain excluded; water still requires an aquatic species.
  Creature reservations remain separate from prop occupancy. All
  generated creatures reserve seats before capture, defeat, Home, daylight and
  mode filtering. Three-cell Chebyshev fauna spacing rejects crowded density
  candidates without refilling them. Authored inhabitants reserve their own
  cells and remain separate feature requests, not credits against a quota.
  `entry.habitatPopulation` reports requested candidates, placements and spatial
  shortfalls. Zero eligible area produces zero requests, not a deferred allowance.
- Reserve candidates use the same species rates multiplied by the maximum
  additional `landEnemyCountMul` share, placed after base candidates. Easy and
  hard both sit at 1.5× today, so both show the whole reserve.
  Finite street rows may mark specific members as mode reserves too. Every mode
  materializes the same shared bodies; `HabitatSpawns.reserveVisible` shows its
  share without rerolling identities. Counts are expected density, not an exact
  1.5× ratio in each individual tile.
- The fauna reserve (`faunaCountMul`: Casual 2×) rolls each peaceful fauna row
  again at the maximum additional share and is seated after every other
  population, including street residents. It claims no shared seat (only its
  own ledger, one cell closer than the usual fauna spacing), so every other
  body stands where it would without it; `HabitatSpawns.faunaReserveVisible`
  shows a mode its share. Tiles spawned before the how-to card is answered
  keep the hidden animals on `entry._hiddenFaunaReserve` for the answer.
- Casual's half headcount (`enemyCountMul`) is a per-player hide of hostile
  surface residents and cave packs (`EnemySpawns.modeShowsEnemy`); lair guards
  use `lairGuardMax` instead. Nexus density singles opt into existing
  party scaling, which creates owned extras without changing their base rates.
- Every themed street holds one gang post per owning tile
  (`StreetVariants.STREET_GANGS`): a group drawn off the street's `rec.key`,
  generated for everyone. `Difficulty` `streetGangShown` sets how many members
  a mode shows (`StreetVariants.gangVisible`: hard all; easy a few from the
  tail, often none) — hidden, never rerolled. The posts are requested after all
  other street requests and claim no dressing cell, so base seats and scenery
  never move; `street_population_rates.test.js` pins the baseline with them excluded.
  Half the themed streets (`STREET_HORDE_SHARE`, off `rec.key`) also hold a
  larger horde post mid-fragment (`StreetVariants.STREET_HORDES`, raven flocks
  and night-only bat swarms among them), shown only where `Difficulty`
  `streetHordes` is set (hard). A `night` row's members carry `_nightOnly`,
  which `EnemySpawns.surfaceActive` gates on the surface night threshold.
  Plain, unthemed roads have no street owner and get no gang.
- `HabitatSpawns.ENEMY_PACKS` opts rats, goblin fighters, skeletons and pirates
  into spatial groups in both surface and cave ambient generation. An anchor
  is solo 35% of the time or requests 2–4 members 65% of the time. Rates remain
  expected individuals: anchor probability divides by the 2.3-member mean.
  Members use fixed nearby seats within three cells, remain in the same winning
  owner/cave habitat, and pass every normal gate. A blocked anchor loses its
  group; blocked child seats drop without relocation or refill. Saved defeats
  are applied after reservations, and child aliases preserve former singleton
  identities. Authored encounters and hive births retain their own counts.
  Each Nexus body opts into party scaling once; the pack adds no second allowance.
- Goblin runts use the same pack profile. Goblin Gang Street, Barricade and
  Snare each declare 0.5 runts per 1,000 eligible cells in the regular road
  density table. These replace the fixed street gang posts; barrel stacks
  remain dressing. Wrecks no longer offer a goblin gang encounter.
- Conditional fauna selection (including nest discoveries) reads those same
  declared species rates. Legacy profile mixtures and tile-budget constants
  remain only for old-save alias replay. Crows retain Grass/Grove/declared-road
  placement; Ravens remain Residential. Cat, Deer and Butterfly physical terrain
  restrictions remain. Underground floors do not generate ambient rabbits.
- `EnvironmentalPopulations.run` allocates finite and length-based requests for
  street residents, shoreline fauna and path inhabitants through the shared
  creature executor. Geometry adapters supply counts, identities and candidate
  cells; the executor owns legal placement, reservations and capture filtering.
  Street residents join the main habitat pass after density draws, preserving
  the existing per-street/per-post budgets without spending ambient density.
  They use ordinary AI, including the existing roaming ambush behavior, rather
  than building-garrison wake and leash rules.
- Shore fauna retain the declared shoreline-length rows, caps and 70% count
  scaling. Their requests exclude Nexus and road ownership; captures never invite
  a top-up. Placement shortfalls remain visible in `entry.shorePopulation`.
- Path fauna use fixed/length rows owned by canonical path sections; Park Path
  chooses one butterfly type and 1–3 slots per section. Current map section keys
  include tile-boundary cuts: this does not claim to stitch an entire OSM path
  across tiles. Variety's three snakes are likewise section-owned requests,
  separate from ambient density, and remain inside the winning corridor.
  A road or path theme's ordinary animals are fauna rows of its
  `HabitatSpawns.DENSITY_ROWS` entry (`Roads and paths:<id>`), the same table
  every variant uses: cats on Lantern Row, dogs at a Barricade, rabbits on a
  Greenway and Berry Trail, rabbits and dogs on Rocky, rabbits, butterflies
  and chickens on Grassy Lane, deer and rabbits on Old Growth, crows on the
  Haunt, chickens, rabbits and butterflies on the Way of Variety. A theme with
  no fauna row borrows the fauna rows of the land underneath (`densityRows`);
  one with its own keeps exactly those, so its rates sit above the land's.
  `pathFauna` stays only for the three section- or length-counted exceptions
  (Promenade metal slimes, Greenway deer, Park Path butterflies); add new
  path animals as density rows, not `pathFauna` rows.
- Bush ambushers (`EnvironmentalPopulations.BUSH_AMBUSHERS`, `bushes`) run
  last, after path fauna and before the per-player cull, so no earlier seat
  moves. Each wild bush (`BUSH_CROPS`, never a nest or golden bush) rolls once
  off its id; under the largest `Difficulty` `bushAmbushShare` it seats an
  `ambush: true` foe for everyone (`bushfoe_<bush id>`, shared), its kind
  weighted by the bush's ground (thieves among houses and shops, slimes in the
  open, moss slimes in woods; unlisted ground such as a grove's thicket holds
  none). Each mode shows the bushes whose roll is under its own share
  (`bushAmbushVisible` in `EnemySpawns.surfaceActive`), so easy's are a subset
  of hard's. The Home sanctuary and demotion overlay apply through `_surfaceSpawn`.
- Runtime births share `CreatureSpawns.canPlaceAt` for terrain, optional live
  clearance and duplicate checks, then `register` for a single insertion by ID.
  Registration never rolls or relocates. Interaction, rare-visit, summon, hive,
  story and contract controllers retain their clocks, caps and saved progression;
  atomic operations such as slime splitting validate the whole operation first.
- New ambient identities include owner, species and cell. Saved filtering never
  frees a seat. The old quota and Nexus-block generators run only when translating
  older saved IDs, not to add live populations. Migration matches species, owner
  and reserve type, assigns distinct new bodies before reusing them if the older
  population was larger, and retains all historical aliases on their target.
  The former species-first RNG stream is replayed to preserve unrelated legacy
  draws; its counts are compatibility inputs, not live tuning.
- Cave ambient rows use `EnemySpawns.caveDensityRows`: total candidate rate
  `min(7.84, 2.94 + 0.49 × (depth − 1))` per 1,000 eligible floor cells (a
  floor row's own `creatureRate` replaces the formula: the sewer's teeming
  vermin, set so a walk meets about one group per two screens), split by declared habitat/floor weights with the existing 5% giant
  share. A floor row's `enemyHabitat` gives every region one family (the
  sewer's rats, bats and six slimes; L7's dragons); only such a named family
  admits a surface signature-only row (the moss and mini slimes). Depth,
  even-floor and lava gates still apply. Entrance packs and twelve-cell roamer
  budgets are retired except for saved-ID translation. Finite cave encounters,
  reserved floor layouts and dragon roosts remain separate; L7 keeps its four-to-one
  red-dragon/red-demon mixture. `entry.cavePopulation` reports requested, placed
  and spatial shortfall; ordinary scatter is no longer centred on stairs.
- Mystic Reef's rounded stone-and-shell clusters replace their flowers with
  one-cell tidepools. The ordinary finite find becomes another guarded pool.
  `ZoneDressing` carves only eligible dry cells, retains a dry perimeter and
  reserves an empty cardinal bank; existing water, buildings, roads, paths,
  occupied ground and access exclusions cannot be carved. Each generated
  pool's `zoneDress.fishStock` policy guarantees one initially stocked T3+
  species through the ordinary `fishSpotStocked`/`spotFish` helpers. Rod catch
  odds still apply, escapes keep the fish, and a landed fish remains depleted
  through the existing `save.fishedSpots` ledger. Shiny sightings use the same
  stock policy as the cast.
- Beach Nexus influence has a hard ten-cell radius (about a 20×20-cell
  extent), including ragged edges and park-derived beach companions. Larger
  mapped beaches remain ordinary sand outside that cap, with normal beach
  spawning. Other Nexus kinds retain their existing coverage rules.
- Finite guards, optional Wetland/Rock sites and authored building
  encounters retain explicit feature requests. Mobile guards exhaust legal seats
  within their feature before reporting a shortfall. Rooted pattern inhabitants
  and core/roof formations retain their exact authored layout seats.
  Ordinary ruin guards use the street-facing doorway selected by
  `BuildingLowPoly.streetDoor`, matching building rendering. Seats stay within
  three cells of the doorway and before the street, subject to the normal
  spawn gate. A blocked frontage drops its guards instead of moving them behind
  the building. With no detected doorway, the existing ring remains. Fort and
  castle core/roof formations keep their authored seats.
  Doorway geometry and converted street segments are cached per generated tile
  and source footprint; seats and live eligibility remain fresh on each wake.
  Map review shares one live-occupancy snapshot within each synchronous tile
  batch, where no objects change between buildings.
- Triggered bush fauna and ambient haunting consult the owning habitat. Headstone
  ghosts, starter/story creatures, crop pests, saved pets and summons remain
  feature/progression/player-driven exceptions; all placement still uses the
  shared gate. Hazards such as vents and whirlwinds retain their own system.
  Whirlwinds form and wander only on plain GRASS, PITCH and SCHOOL cells
  (never park, playground or a Nexus zone's terrain) that a landcover, landuse
  or park polygon mapped (`entry.mappedLand`: unmapped ground defaults to
  GRASS and is mostly the gaps between houses), and never within
  `HomeArea.isNear` of the start; a Scroll of Wind gust is not bound by these.
  In the local gusty hours (`Whirlwinds.CONFIG.gust`) one likelier roll raises
  a spaced group of several.

- Rendering and simulation use `EnemySpawns.isSurfaceResident`, including
  habitat-only residents without ordinary roster metadata. Evening suppression
  is reevaluated after dusk and dawn, including specialized Metal Slimes.
  Home-fauna refresh retains deer candidates between creature-list changes;
  their current positions, health, catches and ownership still select the one
  resident each step. Home, tile and discarded-mask changes invalidate the
  cache. Active creatures recheck policy during simulation; distant creatures
  use the surface recheck clock instead of a full-world eligibility scan.

## Explicit owned populations

`SpawnPipeline` executes both ambient and explicit requests. Ambient rates alone
resolve the most-specific zone. A feature, interaction, timer, contract, story
Event or saved identity arrives with its owner already chosen; it never retries
an ambient or parent table. `CreatureSpawns.OWNED_RULES` declares the source and
category, and `generateOwnedSteps` shares activation, finite count/live cap,
duplicate checks, placement, creation and successful completion. Existing seat
selectors retain their geographical, occupancy, formation and arena rules.
Failed seats do not add identities to the request's supplied live set or invoke
its completion writer. Sliced selectors/factories keep their yield boundaries.

Building guards, citadel guards, road posts, daily gates and habitat sites use
`Lairs.FOCUS_RULES` and the same garrison lifecycle. A citadel does not allocate a
second population. Triggered hive births, reveals, fishing, nest discoveries
and haunting retain their own activation/count sources and clocks; the shared
executor never advances time or decides when a failed activation is consumed.
`CreatureSpawnTriggers` names ordinary trigger rules; these are not story Events.

**Events** are unique story progression owned by `StoryEncounters` or `Starter`.
Their saved prerequisites, dialogue, stages and completion remain in those
controllers. Repeatable contracts and temple trials keep separate controllers,
calling owned execution for their inhabitants. Trial opponents use an arena
record adapter rather than the surface grid or ordinary creature record shape.
Summons, splits and party scaling retain their existing child slots, conserved
HP/rewards and opt-in count modifiers; they share creation rather than density.

`createOwned` materializes an explicitly selected identity through the same
executor and records its source/owner. Its callers retain their existing caught,
contract and saved-animal checks; it does not itself scan world populations for
duplicates. For batch requests, `generateOwnedSteps` accepts an existing-ID set
or lookup and rejects duplicates before seat selection, updating the set only
on success. Saved pets, residents and hatchlings keep their IDs, health and
ownership; restoration never creates a new ambient allowance. Object growth,
restock and player placement remain identity-bound state operations, not another
spawn-rate roll.

## Authored preview sandboxes

- `SandboxScenarios.build` converts a versioned semantic cell matrix and explicit
  prop/creature placements into ordinary tile entries. `FloorSandbox.writeScenario`
  uses the same session-storage transfer, installation and disabled-save path as
  the floor viewer. Producers own layout generation; the adapter does not reroll
  terrain or ambient populations. Creature IDs derive from scenario, mode, seed,
  species and cell. Restarting reloads the same authored snapshot.
- Scenario cells become real terrain (including actual water and lava), with a one-cell
  rock boundary and square padding. Player starts on dry, unoccupied ground.
  Creatures use the normal factory; preview props are decorative `sandboxprop`
  objects with supplied art. Explicit `pushable: true` blocks use `PushBlocks`: tap
  from a cardinally adjacent cell to push one cell into clear, loaded, dry ground.
  They block walking, never chain-push, fill water or repaint terrain, and retain
  their identity/art when moving across tile boundaries. Positions last for the
  sandbox session and reset on reload. The cardinal destination rule is shared
  with temple block trials. Other preview props remain decorative.
- Bounded PNG/WebP/JPEG data URIs travel with the snapshot; the art manifest and
  semantic cells let the renderer reuse floor-specific preview art. Dimensions,
  placements, payload and image sizes are checked before storage. The return URL
  is HTTP(S) only. Scenario loads suppress automatic Home placement/clearing, Home variants,
  normal spawns and unrelated depth generation; ordinary floor-viewer transfers preserve their existing behavior.

## Generation, saves and tiles

- Fresh players start with zero coins in every mode, including sandbox. Mode
  selection never changes the purse, and sandbox fixture reloads never grant
  coins. Loading an existing save preserves its earned balance.

- After surface POI placement settles, `assignScholarFallback` upgrades one
  surviving Scriptorium (library or college) to a Scholar when the tile has no
  Scholar. The smallest stable object id wins, independent of input order or
  player progress. This service override preserves the source POI class, id,
  treasure rules and underground chest mirrors; existing school Scholars take
  precedence. Selection precedes live overlays and never depends on visits.

- Spider webs save their absolute cell, world position, depth and wall-clock
  expiry in `save.spiderWebs`. Spider Path webs instead regenerate from their
  section seed, remain while their surface tile is loaded, and never enter
  this expiring save list. Shots landing on permanent silk do not change it.
  Shot webs survive reloads and tile eviction until
  24 hours after landing; another shot refreshes that cell without duplicating
  it. Silk in flight is transient and is cleared when depth changes.

- Grassland (including unmapped ground), schoolyards and pitches share a
  harvestable tallgrass pattern covering roughly half their eligible ground.
  `BiomeProfiles.GRASS_FILL` places dense circular stands with open gaps and
  sparse random tufts between them; globally seeded regions continue across
  tile boundaries. Roads, building footprints, restricted sites
  and authored zone/road replacements still take precedence. Cover coexists
  with ordinary props and herbs; it does not reserve their spawn seats.
  Existing grass IDs remain unchanged; a newly shared grass cell receives a
  `_grass` suffix only when its underlying plant already owns that ID.
  School fields retain common PetNip and rarer Nettle beneath the cover.
- Major-and-Medium road verges (`WorldGen.ROAD_CLASS_MAJOR_VERGE`, never road
  ground) carry the `BiomeProfiles.VERGE_SCATTER` rows: pickable mushrooms
  beside MD and LG roads, berry bushes beside MD roads only. Each row rolls
  its share per cell off its own salt in the final-grid pass; the first row to
  fire keeps the cell, and a row's `prefix` is its saved id prefix. A verge
  cell's road is the nearest painted `ROAD_MD`/`ROAD_LG` cell within two cells.
  The plants take the ordinary wildplant cull and `BiomeProfiles.vergeAllows`
  (any soft ground the biome does not block) instead of the biome's flora list.
- Ambient forage (`BiomeProfiles.AMBIENT_FORAGE`) seats a weighted forage
  crop on a uniform share of ordinary landcover cells (grass, commercial,
  parks, schools, forest and similar; not residential, which its small-road
  variants populate), each rolled off its cell
  hash in the final-grid pass. It is ordinary ambient scatter (`wa_` ids):
  the spawn gate keeps Excluded ground such as farmland, orchards and golf
  bare, and Nexus and Road Variant areas replace it. Survivors pass
  `vergeAllows`.
  Plain Small-road verges
  sample herb seats on both sides every 21 metres; PetNip is the common roll,
  Nettle the rare one. The ordinary spawn gate excludes unsafe seats, road
  nexuses and themed stretches. Both herbs use the standard wildplant harvest
  lane; PetNip feeds pets and Nettle supplies the Home Growth Powder recipe.
  The same roll grows a bush above the herb band (`PLAIN_BUSHES` in
  `street_variants.js`; 8% shrub, 2.5% berry, 1.5% poisonberry of the
  seats): mostly ordinary shrubs, with berry and poisonberry bushes mixed
  in, still fewer than the herbs.
  Residential verges instead keep PetNip uncommon at 12% of eligible seats.
  Its excess former seats become clipped hedges, keeping the total greenery
  density and rarer Nettle placement unchanged.

- Every house fronting a plain (unthemed) Small street stands 0-2 loot barrels
  (`HOUSE_BARREL_ODDS`: 50% none, 40% one, 10% two)
  on the verge before it, clustered side by side a cell back from the kerb
  (`StreetVariants.dressSteps`, the house barrels pass; `HOUSE_BARRELS_MAX`,
  `HOUSE_FRONT_REACH_CELLS`, `HOUSE_FRONT_SPAN_CELLS`). They are always
  wooden barrels (`barrelStyle`); clay pots belong to Pottery Road. A house is a run of house-tier building cells a
  ray out from the band's edge reaches within five cells; forts, castles and
  another road in the way end the ray. The count is a hash of the tile and
  the house's first wall cell, so every player sees the same; a terrace counts
  a house per frontage span. Seats take the first free verge cell out past
  the kerb cell, on the reward gate, so none stands on a Major-and-Medium
  kerb; the kerb cell itself is the last resort for a one-deep frontage.
  Themed stretches and Major roads stand none. A generated barrel is not a
  place: it draws no POI pad (`render.js`, the pad pass); a bin POI (a waste
  basket or recycling point) wears the full pad (`padShapeKeyForPoi`). One seat in ten (`HOUSE_CRATE_SHARE`, a hash
  of the seat) stands a tier-1 restocking crate instead of a barrel.

- One percent of wild longgrass cells hide an egg, selected deterministically
  from the plant ID by `wildplantHiddenItem`. Clearing the cell gives the egg
  alongside the grass and preserves the independent coin bonus. These cells
  do not use the nest-bush wiggle. The `grass-cover` tap handler clears one
  covering square before co-located plants, chests or treasure can react.
- Cleared wild longgrass, the wild herbs (the wild flowers, PetNip and
  the nettle) and the picked berry and poisonberry bushes (the rows of
  `SaveState.WILD_REGROWTH`, read through `SaveState.regrows`) return after
  an independently sampled exponential wait averaging two real days
  (`SaveState.GRASS_REGROWTH_MEAN_MS`, every row's mean today). A crop grows
  back by having a row; the mechanism is one. A picked berry bush stands as
  a bare bush meanwhile (`WILDPLANT_RULES` `pickedCrop`) and fruits again
  when its id leaves `picked`; the golden berry bush has no row. Tapping a
  bare bush starts ordinary shrub axe work, including on Small roads. Completion
  awards wood once, records the plant in `chopped`, and cancels its fruit-regrowth
  deadline. It does not repeat fruit, nest, treasure or shiny rewards. Rendering
  and tap targeting share the bare-plant view; chopped plants stay gone on reload.
  Harvest records the deadline in `save.grassRegrowth`; normalization and
  the ten-second save heartbeat remove expired ids from `picked` /
  `burnedObjects`. Deadlines persist across reloads and run while offline.
  Generated plants stay in their tile lists, so the ordinary spent-state
  renderer reveals regrown plants without rerasterizing. The heartbeat
  discovers already-cleared plants from older saves in nearby loaded chunks
  and starts their clocks on that visit; ids cannot safely be inferred from
  prefixes shared with other crops. Player-owned plants and all other cleared
  objects (bushes, berries, barriers) retain their existing rules.
  Tilled soil ends regrowth: tilling a cell, or the heartbeat finding a
  cleared plant on a tilled cell, sets its deadline to
  `SaveState.stopRegrowth`'s never-arriving mark, and a plant that already
  grew back through a bed is cleared again.
- The till refuses any cell where something stands as drawn
  (`Render.wildplantView`), so a picked berry bush's bare remnant blocks
  the hoe like the bush itself.
- Picking a wild berry records its original id in `save.picked` as usual,
  but leaves the same bush at that location, with only its berries removed.
  Mature berry bushes use the ordinary bush frame and scale; a texture baked
  once at scene creation adds the berries without changing the foliage. The
  `WILDPLANT_RULES.pickedCrop` render view survives reloads without another
  save field; the remnant is scenery, not another berry or wood reward.
  Burned bushes/ground stay cleared. Farmed crop harvesting is unchanged.

- Do not add save/data compatibility migrations until the user requests them.
  Retired save formats may be discarded; keep current-state defaults, validation
  and runtime cleanup separate from compatibility conversion.

- Surface gameplay tiers apply at every dungeon depth. Each floor inherits the
  immutable surface tier field with its access reasons; digging and floor paint
  cannot reopen Excluded ground or remove Passing restrictions. Live terrain and
  occupancy are checked on the current floor. `floorSpawnWhy` preserves the
  source evidence, and cave source snapshots carry the tier field alongside it.
  Underground tiles retain road geometry for chase boundaries and warnings. Farm and orchard interiors and golf grounds retain
  their source access restrictions. Eligible field rims remain measured from
  source footprints; roads, POIs and later paint cannot create interior edges.

- A named place shows what it is named for. `Underground.decorate` records each
  route theme's pieces in `plan.dressed`, and `UndergroundStories.at` names a
  passage only while one is in sight. Gem-themed places pass `themed` to
  `Underground.gem`, which skips the ordinary quartz thinning. Route and drill
  shrines share `Underground.shrineSpacing`: never two in one view, tile seams
  included (drills relax it only when a cramped floor would miss its ten).

- L3 fills eligible ground between authored areas with connected goblin-warren
  rooms (`CaveAreas.planCity`, configured by `floorProfile(3).warren`).
  Shared walls have two-cell doors; clipped rooms retain open rims, and route
  clearings, landmarks and stair approaches stay clear. The city owns its empty
  ground so ordinary rock scatter cannot refill its passages. Room encounters
  use stable IDs and the class-specific safety gate; finite stores share the
  existing cave-container budget. About one in ten complete city rooms gets a
  Goblin Hive, selected by a stable world-room hash and seated off the passage
  lanes. Hives emit Goblin Runts through the shared foreground hive lifecycle;
  destroyed hives stay defeated. The drill budget is placed before the city.

- L3 pressure plates are subtle floor marks, visible only within one cell of
  the player's body. Stepping on one triggers its paired rolling ball, spike
  wall or gas grate once per encounter. Gas grates stay inert until pressed,
  then emit the existing poison/paralysis gas burst rather than a periodic
  geyser eruption. City passages may host traps despite the city's ambient
  reservation; actual objects, landmark approaches and the hazard safety gate
  still exclude placement. Grove ghost plates retain their existing visibility.

- L2 carries the natural cave profile previously used on L1: its authored
  areas have no goblin warrens, and `generationDepth: 1` retains the original
  depth seed and deterministic slot ordering. L1 sewer keeps its own grove
  menu. Physical-depth encounter, ore and travel progression remain
  unchanged by this wall update; saved object IDs still include actual depth.
- Every underground floor carries a grove menu. Floors 1 and 4–8 read at
  least four variants from `GROVE_MENUS`; the `floorProfile(2/3).caveAreas`
  rows own floors 2–3's classic six. The program variants include moat islands:
  `CaveAreas.ISLANDS` paints cell-exact
  water or lava rings with seeded per-angle jitter, stepping-stone lanes on
  the crossings, and move the grove's surviving mirror cache onto the island
  focus — never minting one. Theme dressing seats through the street art
  table (`_streetArt` on wildplants, mineralrock and clay-pot barrels), so
  the program ships no new art; stakes carry silk and stalagmite slows.
  Each variant rolls a signature enemy set (`CaveAreas.SIGNATURES`, often
  one kind, chance-gated on the area's own seed stream; named-zone roster
  exceptions follow the spring-skeleton precedent). Deep floors (4–8) never
  draw the shared `caveContainerBudget`; their groves dress themselves.
- Authored cave areas use `ZoneVariants.anchorFrame` and run before ordinary
  floor passes. Keep their empty-ground reservations separate from object
  occupancy (`CaveAreas`); ambient spawns must respect both. Derive deeper
  floors from `geologyGrid`, before authored terrain changes. Ordinary cleanup
  and gem conversion must leave `caveArea` pieces intact. Authored warren
  stores spend `WorldGen.caveContainerBudget` before ambient barrels.
  Underground quarry (parking-lot) regions fit one roofless 5×5 stone ruin on
  existing connected floor where space permits. Low connected stone walls
  surround one tier-matched furniture item, a Floor Lamp and two quarry crates.
  Furniture uses the floor tier up to the catalog maximum (currently tier 3);
  lamps are additional to that item. The full room and doorway approach stay
  clear of ore and enemies. Narrow or protected footprints get no partial ruin.
  Ruin crates are authored rewards, separate from the ambient barrel budget.
  Generated furniture can be collected once through the ordinary picked ledger;
  its lamp lights the underground room until collected.
  Quicksand caverns are grove variants on floors 2–3. Native sand tiles mark
  their pools; `caveAreas.quicksand` records the hazardous cells. Ordinary sand
  remains safe. Cardinal approaches, the focus, routes, occupied ground and
  landmark halos stay dry; ambient dressing respects the area reservation.
  Dungeon mazes on floors 2–3 repeat the reviewed 34 × 33 braided wall mask
  (`CaveAreas.mazeBraid`, the one maze generator — the grove temple's maze
  trial draws its own small braid with it, [combat](combat.md))
  (spacing 3, loops 77%) in canonical anchor coordinates across eligible grove
  coverage. Fill is diggable `CAVE_WALL`, not rock objects. Clipped boundaries,
  tile seams, routes, landmark approaches and the focus stay open; shortest
  wall-cutting paths connect each eligible component. Protected islands are
  never carved, and components with no existing floor access are skipped.
  Small and thin footprints keep fewer walls rather than stretching the maze.
  Only the focus-owning tile places its seeded Ember shrine or T3 chest; an
  existing mirrored POI chest is replaced with the same identity. Cell-addressed
  encounters use `EnemySpawns.caveKind` for the current floor and the ordinary
  defeat ledger. Player mining applies afterward through the normal dug-cell
  overlay, so returning does not restore excavated maze walls.

- Zone geometry is surface-owned and level-independent: zones, anchors,
  coverage and the road mask are computed once on the surface, frozen in its
  `caveSource` snapshot, and every floor reads that snapshot read-only - no
  zone is re-rolled per level. A floor instead derives its terrain from a
  class-to-terrain mapping over that inherited geometry (`undergroundTerrain`)
  and its content from per-floor tables: enemy habitats mint their own
  per-depth regions (`THEME_BANDS`), while chest mirrors, torch sites, quarry
  provenance and spring caves inherit surface anchors. The street mirror and
  any per-floor road clearings are level-scoped projections of surface lines.
  On L2, only Small roads become road-derived cave walls; Medium/Large roads
  and paths remain open terrain. Route projection cannot carve the L2 Small-road
  walls. Buildings and water retain their existing wall mapping. L4 carves
  surface road footprints (including paths) plus a one-cell buffer into
  connected tunnels, preserving surrounding deep stone and eligible public
  clearings. `floorProfile(4).roadTunnelBufferCells` owns the clearance;
  physical road masks retain wider carriageways, with terrain routes as a
  fallback. Tunnels do not become settlement clearings or surface street
  overlays. Open terrain
  does not relax inherited spawn safety.
  The Underdark floor opts into harvestable longgrass via its floor-profile
  `grass` flag. A final cave pass reuses the surface grass-stand candidate mask on surface
  grass-fill terrain, plus generated surface longgrass seats in parks and grassy
  lanes. It reads the immutable surface grid and generated plants, so harvesting
  above does not reroll the fungal field. It then applies the ordinary floor, spawn-safety and occupancy gates; it never
  displaces landings, rewards, authored areas or existing cave flora. IDs are
  stable per depth and absolute cell.
  `docs/design/floors.md` owns the per-floor catalog.

- Player movement permits wading through actual water on every floor, including
  sewer scenarios. This does not change `WorldGen.isWalkable` or spawn safety:
  land creatures and ground drops still avoid water. Cave walls remain solid.

- A per-floor rule - rope seals, fall seals, hazards, lighting levels - reads
  one owning table keyed by floor, never a depth literal at a call site.
  `WorldGen.floorProfile(depth)` owns cave terrain, street projection and gem
  probabilities, flint-bearing rock frequency, authored cave-area weights/carving/garrisons, pressure traps,
  the vent kinds a floor erupts (ambient finds, and the seeded
  `entry.underground.vents` beside projected routes, live seats that
  `EnvironmentHazards.syncPathVents` runs), the generated barrel allocation (`barrels`
  `{ min, span }`, read by `caveBarrelBudget` and the shared container budget;
  the sewer's heap, the natural cave's dozen-odd, none elsewhere), wall-hugging
  static creeping-vine runs (`vines`, the sewer; the `vines` cave pass, after
  the drills so it takes no reward seat), whether the
  projected route lanes are channel water that seats nothing (`channelWater`,
  the sewer: the lanes join `occupied` before any pass and reach the runtime
  draws as `undergroundReserved`), which catch pool its water is fished from
  (`fishPool`, an items.js `FISH_POOLS` table; a sewer spot's id carries its
  depth, so the pond above is never emptied by it), arrival story IDs and
  entry keys. The terrain ladder is sewer 1 (building walls), natural caves 2 (the old
  L1 mask read directly from the surface), goblin city 3, deep-stone clearings and road tunnels
  4, open fungal 5, lava 6, and dragon masonry 7–8. Lava and dragon strata
  read surface geometry directly; an open fungal floor must not erase lava
  footprints. Lava building cells are ground-level `CAVE_LAVA`, not rockwalls.
  Clearing rewards carry the receiving depth; biome tints follow the profile.
  Keep story copy in the presentation module;
  choose its story through the profile. Depths beyond the explicit rows inherit
  the default profile, including the infernal entry key.
  `DungeonProgression.ROPE_SEALED_FLOORS` governs rope descent, sinkhole and
  authored cave-hole minting, and both fall checks; lighting already derives
  its per-floor ambience from depth (`Lighting.profile`, `litDim`).

- Flint Field's central disk contains mineable flint-bearing rocks instead of
  loose pickups. Visible flint seams yield stone and one guaranteed flint.
  L2 marks a quarter of ordinary ambient rocks as flint-bearing using stable
  rock IDs and `floorProfile(depth).flintRockP`; placement and ore rolls retain
  their existing seeded streams. Other floors and loose tar-zone flint keep
  their existing rules.

- Generate the world deterministically; save player changes as id sets and
  player-placed objects in full. The starting area is also stored explicitly.
  Each spawner owns a seeded RNG stream so adding one does not reroll others.
  Weighted draws share `weightedPickAt`; adapters retain their RNG consumption,
  exact boundary comparisons and zero-weight fallback to preserve seeded worlds.
  Placement occupancy uses `PlacedFloor.indexAt` for crops and placed objects;
  surface-only tilled cells must not block placements on other floors.
  `Crops.reconcileTilled` checks saved surface plots after tile loading and
  crop raids, using `isTillableCell` for terrain and roads.
  Unloaded plots and plots with a live surface crop retain their soil. Invalid
  empty plots lose both their tilled marker and bed quality through the saved
  set binding; rendering never repairs farming state.
  Barricades are tier-2 supplies found in supply/field loot or supply shops.
  Finding one unlocks its workshop recipe: three Wood and one Copper make one barricade. Select
  it and tap an empty safe cell to place it on the current floor. Saved
  barricades reuse the wild obstacle's art, slowing, damage and axe/fire/kit
  clearing rules; floor-tagged records survive reloads without reappearing
  after removal. Chopping a crafted barricade returns its recipe wood cost
  without a shiny bonus. `save.barricades` holds every player-placed
  wildplant, its `crop` naming which (`interact.js commitPlacedWildplant`).
  The T2 Wand of Grass (`WAND_SPEC.grass_wand`, 20 charges) is the other
  writer: held, a tap on free surface soil a hoe would take (`isTillableCell`,
  the `minor` spawn policy, never a road band, Home or a cave) grows
  player-owned long grass for one charge. It never regrows once picked.
- Indoor mall POIs retain their original map cells instead of migrating to
  building frontage. `WorldGen.indoorMallPoisSteps` classifies each source
  building component independently: at least 4,000 m², at least 9 distinct
  POI positions inside, and at least half 15 m or more from its walls.
  Courtyard holes subtract area, exclude contained pins and count as walls;
  disconnected buildings never pool tenants. Buffered map points participate
  in classification, while the existing tile-ownership rule still controls
  placement. Ordinary buildings and shallow strip centres keep frontage
  placement. `shop=mall` alone cannot override the geometry: both enclosed
  Orchard Park and outdoor Orchard Plaza use that tag. The rule is a geometry
  heuristic, not an entrance-access guarantee; missing tenant mapping and
  clipped footprints can leave an enclosed mall using frontage placement.
  The same containment census exports `entry.retailInteriors` for buildings
  containing at least two distinct public commercial POI positions (using
  `commercialPoiKind`), including smaller strip centres with no area/depth
  minimum. Private offices, coincident duplicates and courtyard pins do not
  supply booths. This rendering metadata preserves all source polygon rings
  and holes in absolute world-frame metres, with global-MVT geometry keys
  stable across buffered copies and save scales. It does not change frontage
  placement or the enclosed-mall classification. Entering a footprint uses
  the shared Home interior floor and outside-darkening engine; courtyard
  holes remain outside.
- Every surface castle footprint also supplies an indoor view, regardless of
  claim state. Occupancy reads `buildingShapes` at the player's exact world
  position, including footprints owned by another loaded tile. Home takes
  precedence; temple zones and fort footprints do not count. Camera peeking
  does not enter or leave a room, and evicted shapes cannot leave stale
  occupancy. This is rendering state; castle ownership and encounters are
  unchanged.
- A POI chest's tier is its tile's QUOTA SEAT (`WorldGen.seedChestTiers`):
  each tile seeds ~1 T5, 5 T4, 11 T3, 36 T2 (x1..x2 over 100..1000
  budgeted POIs) onto its best-ranked POIs (the MVT `rank` tag),
  round-robin across chest categories; everything else is T1. A bus stop
  never takes a seat: it is always a regular restocking crate
  (`loot.js chestAlwaysCrate`), because the wagon art belongs only to the
  old-trade-road mercenary stop. Vista chests
  are fixed T5 outside the budget; a Nexus chest can win a seat without
  spending one (+1 on top). Each underground floor re-seats its own pyramid over
  its mirrors (the rank rides down), and the cap CLIMBS underground
  (`loot.js chestTierMaxFor`: T6 from depth 4, T7 from 7) while the depth
  bonus stays `+floor(depth/2)`. Unseeded chests (hand-placed, sandbox) are
  the unstamped T2 - the old count ladder is retired, and `o.poiDensity`
  now only feeds restock days and POI coin bursts. Breakable pots and
  barrels select their loot mix by stable appearance (`barrelProfile`). Surface
  waste-basket/recycling POIs share `barrelDensity`, the combined tile count
  stamped with POI density (including restamps after live additions). At ≤10
  containers, each is full with a 75-coin budget; at ≥200, each has a 20% full
  chance and a 15-coin budget. Both interpolate linearly between endpoints. Items
  size to that budget; a clay pot's coin result pays a fifteenth of it
  (`CLAY_POT_LOOT` `budgetDiv`: 1 coin at 15, 5 at 75).
  Generated non-POI containers keep the table's 45% full odds and a 15-coin
  budget, where about a quarter of smashes pay the signature find: a barrel's
  one apple, a pot's one coin (`BARREL_LOOT` / `CLAY_POT_LOOT`). Full
  containers pay that budget as coins or use `ChestThemes.quantityForBudget`
  for item stacks, including category shares and caps; higher budgets never
  promote item tiers. All containers remain permanently smashed after use.
- A stable object-ID roll makes 10% of ordinary wooden barrels explosive.
  Goblin Gang also places red barrels that always explode. Pots and caches
  are excluded; explosive barrels arm instead of yielding container loot.
  The fuse and blast are owned by `ExplosiveBarrels` (see combat).
- The Ring of Gathering draws loose coins gradually toward the player;
  `COIN_COLLECTION` owns the pull speed and arrival distance. Collection pays
  only on arrival and preserves the generated coin’s one-time ledger.
- An X mark is hidden (`HiddenObjects.treasureHidden`) until the feet stand
  on a neighbouring cell (`HiddenObjects.tick` records it in
  `save.hiddenDiscoveries`), or within the vision disc with Perception; until
  then it is neither drawn nor diggable. A covering rock adds no rule of its
  own. Discovery rechecks nearby lists after runtime spawns and after breaking
  cover, even if the player stays in the same cell. The Treasure Map's dot is apart.
- Concealed caches are a distinct `cache:true` container family with stable
  cell-derived T1–T3 tiers and their own variant-themed reward tables: seed
  (Gone to Seed), fruit (Orchard), forage (Old Growth), occult (Haunt), sacred
  (Pilgrim), supply (Spider), and magic consumables (Paralysis/Confusion).
  Generation attempts one per street/tile on eligible unoccupied verge ground.
  `concealed:true` requires exact player-cell contact or a direct own-cell tap,
  regardless of Perception; the first tap reveals without opening. Discovery
  persists through `hiddenDiscoveries`; covered finds still require removing
  their physical cover. Normal chest opening persists, but cache loot, tier,
  art and one-time behavior remain independent from ordinary chest quotas,
  restocking and mimics. Legacy `revealOnCell` records retain their discovery rule.
- Ordinary surface rewards and snares use `WorldGen.SURFACE_INTERACTABLE_ROWS`.
  `SpawnPipeline.ownerAt` selects only the winning owner; the declared basic
  terrain rows never fill a road or Nexus footprint. Those owners keep their
  authored finds and hazards. `SpawnPipeline.roll` keys each row independently
  by owner and canonical tile/cell, then the shared executor commits accepted
  placements. Blocked candidates disappear without replacement or parent fallback.
- Buried-find rows use `loot.js X_MARK_FREQUENCY`: ordinary scatter, footpath
  neighbours, inland sand, residential frontage, park and schoolyard ground
  have independent cell rates.
  Frontage is a residential cell touching a road, band or footpath; no tile
  minimum, maximum, POI deficit or extra singleton supplies another allowance.
  Shoreline finds retain an explicit length selector over eligible basic-Sand
  waterline cells, the 0.7 density multiplier and farthest-first spacing.
  Authored parking and hoard marks remain one per feature. All candidates are
  prepared before player overlays and keep positional found-ledger identities.
- Surface traps read the same owner table and hazard gate, with path-side or
  park-edge selectors. Mode and tile danger multiply the row probability;
  they no longer select a count from a fixed tile budget or reservoir. Raising
  the rate preserves lower-rate candidates. Sprung/disarmed IDs remain stable.
- Cave coins, buried finds, loose floor torches, ambient barrels and traps use
  per-cell density rows in `CAVE_PASSES`/`runCavePassSteps`, with the shared spawn
  executor. Cave loading yields every 256 scanned density cells; synchronous
  compatibility wrappers produce identical records. Their existing nominal means are normalized to 240×240 cells,
  except coins which retain the old pivot mean as a cell rate. No runtime
  4–8-coin allowance remains; only generated seeded coins materialize, and
  collection persists through `foundTreasures`. Reserved authored areas and
  occupied/excluded floor cannot donate their missing population elsewhere.
  Stair landing torches, drill guarantees, rock/mushroom clusters, wall lights,
  fairy rings and authored stores retain explicit feature/layout selectors;
  these use the same commit executor without flattening their geometry.
- A GREAT X (`loot.js GREAT_X`): `GREAT_X.share` (a tenth) of every X mark,
  whatever stream laid it, chosen by `isGreatX` off the mark's id. Drawn thick
  and dark red, it digs the `treasure:great` pool (gold, a tool or weapon, or
  other equipment) through the same handler, hiding and found-ledger.
- Ordinary T1 crates use a basic-terrain probability of 200 / (240×240)
  eligible cells, preserving the old nominal full-area density without a
  POI census, threshold, deficit or target refill. Occupied candidates do not
  move. `entry.rewardPopulation` reports eligible cells, expected count and
  actual additions. The legacy `chestTopUp` flag remains only a loot-tier
  exemption; it no longer implies a quota mechanism. Positional
  `crate_ambient` IDs, one-time opening and landcover loot themes remain.
  Variant T1/T2 top-ups are retired; empty authored rows stay empty. Loot tier
  assignment over existing POI chests remains separate from spawning.
- Treasure trails (`HomeArea.chestTrailCandidates`, up to `CHEST_TRAIL_LIMIT`)
  lead to the nearest unopened T2+ surface chests and unfound, uncovered X
  marks within `CHEST_TRAIL_RADIUS_CELLS` of the player, anywhere on the
  surface, plus the unopened starter relic chest (from Home's door); supply
  crates never get one. The line is faint dashed black ink (`Starter.TRAIL_STYLE`).
  Each frame clips the cached route to the player's distance from its treasure
  (`behindCells`, -1: the line stops a cell short of the feet): it recedes ahead of
  approaching feet and returns when walking away. Segment clipping preserves dash positions and
  separate visible stretches, without adding pathfinding as the player moves.
  The chest at a trail's end rolls `CHEST_TRAIL_TIER_BONUS` tier higher, within
  its depth cap; an X at a trail's end (`Starter.isTrailTreasure`) shows and
  digs without waiting for the feet to stand beside it.
- Each Pilgrim's Way street key owns one tile-local set of 3–6 waystones.
  Waystones scatter deterministically within the two-cell painted verge, at least
  two cells apart. Geometry fragments share the set; fewer than three spaced
  legal seats produces no puzzle.
  Each stone carries `waystoneSet` and the actual `waystoneCount`; all seats
  are claimed together before later ambient dressing. Grounded feet light a stone
  for `Waystones.LIGHT_MS` and toasts the set's progress (“2/5 waystones
  lit”) in the centred viewport toast; tapping an unlit stone says “closer...” and grants
  no lore. All members must be lit simultaneously. Completion lives in
  `save.waystoneSets`, leaves every member permanently lit, and saves one T3
  chest beside the player. Unopened rewards are restored after tile reloads;
  if nearby legal cells are full, the completed set retains a pending chest
  until a safe seat is available. Temporary lights use `save.waystoneUntil`.
- A Small road's end inside the tile that meets no other vehicle way (a
  cul-de-sac) holds one tier-1 supply crate (`o.crate`, no `poiClass`, so it
  gives once): `StreetVariants.dress`, seated like an end piece, capped per
  tile, lowest hash of the end's global point first. Ends clipped at the tile
  edge are not dead ends.
- Chests give ONCE (`save.opened`), including smashed pots and barrels. Crates
  (`restocks`) come back after `crateRestoreDays` (1 for an ordinary crate, up
  to 7 for a class crowding its tile); bike racks, chapels and
  grove shrines daily. Recurring sites take the one day ledger (`Macros.markToday` — it
  keeps a week; `usedToday` / `stillBare` / `restockWaitMs` read it) and glow
  while available (`poiLit`); a refusal is `Macros.waitLine(prefix, ms)`. A
  recurring thing is a ROW of `Macros.DAILY_VISIT_KINDS` (its ledger lane,
  bare days, refusal prefix, optional `open` tap) resolved by
  `visitKindForObject`; rolling-millisecond cooldowns use `Ledger`
  (save.js). A new recurring thing joins that table, never a list of its own.
- Derive generated ids/seeds from tile + local cell or OSM id, never array
  indices, timestamps or save-relative metres. The transient pest deer is the
  id exception. Per-save salts may vary rewards, not positions;
  `WorldGen.setReviewSalt` is for the map-review tool only.
- Every player with the same tile data sees the same generated identities and
  positions. Use `cellsPerEdgeForTile(ty)` and `tileEdgeM / entry.cellsPerEdge`:
  the save's `START_LAT` metre frame is for drawing, not generation.
  Player progress/home adjustments are overlays; player edits must not alter
  the generated grid used to derive deeper levels.
- Reward rolls, recurring events, mode-dependent creature/trap counts and
  player progress may differ. Restoration remains per-save. Deduplication uses
  data/anchor ownership, not tile load order; cached Overpass bins are frame-free.
- Geographic spawn eligibility comes from `GameplayTiers` in
  `src/gameplay_tiers.js`. The tile's `gameplayTiers` field and its reasons are
  shared by generation, runtime births and map review. The classifier uses
  source geometry and access evidence, then resolves overlaps in one place.
  Within one rasterization, `prepareTileSteps` builds source polygon, path,
  road and junction masks once. Both tier passes reuse that temporary geography;
  each applies current Nexus coverage and access/lot masks to fresh output
  arrays. Prepared masks belong to that build, never a persistent tile cache.
  Street surfaces take precedence over surrounding zones: medium/large streets
  are Excluded, ordinary small streets are Calm, and small dead ends are Passing.
  Old Stones coverage includes its absorbed adjoining parking lots as Calm;
  other parking lots are Passing. Mapped school, college, university and education
  grounds qualify as Core recreation ground without a separate park polygon or
  school-hours check; buildings and explicit access/land exclusions still apply.
  Missing qualifying evidence is Excluded.
- Core mapped paths include a one-cell band beyond their edges. They interrupt
  Passing buffers around medium/large roads and intersections, but cannot open
  an Excluded road surface or restricted ground. Intersections receive a wider
  Passing buffer than ordinary road stretches. Buffer dimensions belong to the
  classifier; renderers and spawners consume its result.
- `WorldGen.isSpawnCell` is the sole placement gate. On classified tiles it
  checks the tier policy before live terrain, occupancy and building clearance.
  Excluded refuses every spawn. Passing refuses fast creatures and hazards;
  Calm and Core accept every class, fast movers included (`CLASS_TIERS`), so
  Small-road residents seat beside ordinary small streets. A small street or path no longer
  fails solely because the old road footprint covered its cell. The source
  `spawnWhy` bits retain access evidence and diagnostics rather than acting as
  a second geographic policy on classified tiles. Synthetic fixtures without
  source geometry derive tiers from their explicit terrain and reason evidence,
  then use the same permission table.
- Every static spawner passes its class to `WorldGen.isSpawnCell`; creature
  producers call `CreatureSpawns.isSpawnCell` or `gateAt` with the kind. Creature
  classes derive from the roster and speed tables. Runtime summons, restored
  creatures and generated placements use the same tile field. A new geographic
  rule belongs in `GameplayTiers`, not in a spawner. Occupancy, habitat choice,
  finite encounter budgets and live building clearance remain placement rules.
- Only Excluded private residential ground uses permanent `EXCLUSION_ROCK`,
  which blocks player movement and cannot be mined or tilled. Source residential
  terrain and private/backyard/restricted evidence identify that ground before
  Nexus paint. Roads and paths, including their drawn footprints, never become
  rock. Building terrain retains its surface. Other eligible cells become solid
  rock when houses cover less than 15% of their area; coverage of 15% or more
  uses passable, non-tillable `ROCKY_GROUND` rubble. Coverage uses the union of
  source footprints, so overlapping or duplicate houses do not count twice.
  Ownership protects repainted building cells when intersecting shape geometry
  is absent. Thin slivers at tile edges use the same area threshold.
  Roads, water and building terrain retain their physical surfaces
  while refusing every spawn. Tier classification precedes final placement so
  a rejected cell cannot retain an object from an earlier placement pass.
- Source access evidence still records private/restricted/quiet land, sensitive
  sites, kindergarten grounds, public pier access and farm/golf restrictions.
  `SPAWN_WHY` preserves those source reasons for inspection. Geographic decisions
  consume them centrally through the tier classifier. Villagers retain the live
  building moat, and newly stamped buildings invalidate placements beneath them.
- Place-bound producers, including POI chests and authored road cross-sections,
  share the same Excluded and Passing policy. Authored seats retain their own
  layout and habitat requirements, but cannot reopen an Excluded cell. Street
  obstacles, including tar pits and stakes, count as hazards when applying
  Passing restrictions. Their record classes also govern cleanup and live
  replay, so rejected slowing debris cannot become an active slowdown later.
- The live Overpass fence veto (`privateVetoAt`) is for per-player
  things only and fails open when no successful mask is known. Its last known
  mask stays active during a background refresh or outage; successful masks
  stay fresh for 30 days. Overpass decoration bins are cached indefinitely.
  Both query kinds share persistent per-endpoint cooldowns: one hour after
  failure, six hours after HTTP 429, or a longer server `Retry-After`.
  Memory caches preserve successful and negative results if IndexedDB is
  unavailable, and concurrent callers share the cache read and request.
  Partial Overpass responses never replace successful data. These optional
  requests run in the background and never gate base map geometry.
  Road terrain alone misses drawn roads; the mask uses
  `WorldGen.roadOverlayWidthM` and masks cells when the drawn bands cover
  `WorldGen.ROAD_MASK_MIN_COVER` of their area. Static rewards use the tier
  gate, including Passing. Every timed reward (coin bursts, bounty packs,
  `findWalkableDestination`) stays on the player's SIDE of any MD/LG road
  (`sameSideField`, creature_ai.js) — nothing urgent across a Major or Medium road.
  L1 sewer uses the base ambient snare count (6–10 attempts per tile), rather
  than the deeper floors’ 100× multiplier. The game and floor viewer share this
  floor-profile setting; retained traps keep their seeded positions and IDs.
  The floor viewer alone previews L2 at its base snare count (7–11 attempts
  per tile); gameplay retains the deeper-floor multiplier.
  Cave traps use their occupied-cell set; surface traps sit beside footpaths
  or on park edges, never near a road (`Traps.isTrapGround`).
- Path variant assignment joins connected mapped fragments and balances natural
  endpoints, nearby terrain/Nexus affinity and a soft 300 m length target.
  Ordinary path sections target at least 180 m and are capped at 500 m. Junction-created
  approaches shorter than 75 m merge into the connected through-path rather
  than starting their own theme; well-spaced forks remain boundaries. True
  short dead-end branches retain their geometry but inherit the nearest full
  same-level path section’s theme. Every 20 m, sample beside the path using source ground
  and Nexus traits. A dominant affinity change must persist 40 m on both sides
  to attract a cut. Source endpoints and pronounced bends are also preferred;
  interpolated cuts keep long uniform spans bounded. Choose cuts together to
  avoid short leftovers. Theme affinity uses the same surrounding traits.
  Section keys use their boundary coordinates and mapped level rather than an
  ordinal, so an unchanged downstream section keeps its identity. Boundary
  reasons and lengths are exposed in the map review viewer.
  `streetIndex.pathSections` owns their geometry, stable
  keys, source feature IDs and themes;
  isolated short paths and tile-edge remnants stay physically short. Small-road
  and path themes have a 75 m minimum independent assignment and a 500 m
  section cap, including ordinary road themes; authored 250 m caps still apply.
  Short sections inherit the nearest eligible same-size, same-level theme in
  the tile when one exists, retaining a `subsumedBy` link. An isolated short
  road with no eligible neighbour keeps its ordinary theme. Dressing and all
  paving, terrain and lamp consumers use the same section intervals. Exact T-junctions are joined even when a source line omits the junction
  vertex. Nearby disconnected endpoints are not snapped together. At forks, the
  straightest continuation is preferred deterministically. Different mapped
  levels and bridge/tunnel classes never join, and disconnected geometry
  never joins just because it shares a feature ID. Sections are tile-local;
  generation never depends on which neighbouring tiles are loaded.
  Path sections have a weighted pool of common route themes, Greenway, Park
  Path and Promenade, with Lantern Row, Barricade, Golden Path, Slime Trail
  and Spider Path. All path weights are normalized together. Slime Trail picks one species per stable section
  from green, purple, fire and splitting slimes. Seeded posts every 70 m hold
  two of that species, with a midpoint post on short sections where placement
  allows. These are finite requests through the shared environmental allocator,
  retaining their saved defeat IDs, with no daily reset or extra shrine. Gold coin routes generate only
  as Golden Path, never on small roads. The retired Golden Road row and shrine
  handlers remain readable for saved records; its old weight remains only in
  underground substrate selection to preserve cave layouts. Golden Path uses the
  daily shrine reward. A shrine is seated at each end where safe ground permits;
  both use the section key for one shared daily activation and the same coin
  seats, so either direction works without a second payout. At most one coin
  seat per cell is sampled along the
  exact path centreline, never snapped to cell centres or placed on verges.
  Occupancy and spawn restrictions leave gaps; path-authored seats survive
  Nexus crossings. Scenic overrides still apply. Special Small-road variants
  stay in their road pool; the five common route variants also enter the path pool. A majority-scenic section uses its landscape's look. Scenic restoration bonuses still follow the
  original geographic intervals. Painting, dressing, lamps, stories and map
  review all consume the same section assignment.
- Poison Path, Fire Path, Paralysis Path and Confusion Path retain their
  authored path weights. Their
  matching geysers use seeded verge seats every 42 m, with a midpoint sample
  for short sections. The hazard gate and occupancy can leave gaps. Every
  section attempts a daily shrine before claiming geyser cells, searching its
  length for safe public ground. Poison lends Mending, Fire lends Ember,
  Paralysis lends Shield, and Confusion lends Light; these are ordinary daily
  boons, not immunity to the matching gas. Geysers yield to Nexus coverage.
- Paralysis Small roads seed creeping vines. A colony adds one adjacent land cell
  per 20 seconds of visible screen time, up to 128 cells including cleared ones.
  The circular viewport (including camera peek) gates both sources and new cells;
  unloaded tiles and offline time never advance growth. Saved cells and the
  visible-time ledger survive reloads; cut cells stay cleared. Growth uses the
  hazard spawn gate and avoids roads, water, buildings, Home and occupied cells.
  Road-seeded colonies keep their source variant and remain inside its influence.
  T2 Toxic Seeds use the normal seed planting flow to create exactly one saved
  live vine cell on eligible outdoor soil. They need no watering and use the
  same growth and contact damage; the seed shop and T2 park seed rewards supply
  them. Planting retains the shared Home, Nexus, occupancy and hazard restrictions.
- Spider Path retains its authored path selection weight. A seeded 35% of cell-spaced
  path samples receive permanent webs, with a small seeded lateral offset.
  Another seeded 20% of eligible off-path cells within its two-cell verge get
  webs. Whole road footprints, crossings and occupied cache seats stay clear;
  concealed caches are reserved before either web pass.
  Webs use the hazard spawn gate and reserve their cells; restricted land,
  occupancy, vehicle roads and road-junction safety can leave gaps. One
  two-spider finite request per section seats on safe nearby ground. Both webs
  and spiders yield to Nexus coverage. Web contact
  uses the usual six-second paralysis, once per entry, with flight immunity.
- Nexus interiors suppress Small-road variants using exact coverage-boundary
  intervals shared by pavement, lamps, stories and hazards. The selected theme
  and its stable identity survive; only outside portions receive themed
  dressing. Coverage also clips area claims and hot-road end caps. Paths keep
  their light paving and lamps inside, but Nexus vegetation and encounters
  take precedence: all path/road props, plants, rewards, traps, geysers, guards
  and slow effects yield, including where the Nexus motif leaves a cell empty.
  Affinity is sampled before suppression. Nexus influence follows connected
  routes for up to 150 m, fading with route distance; parallel disconnected
  roads and different bridge/tunnel levels do not inherit it. The path pool's
  normal weights live on its rows as `pathWeight`; Small roads retain `share`.
- Every eligible Small-road stretch has a variant, including short ends and gaps
  between special sections. The existing special-theme roll retains its rarity;
  its remaining stretches select a common route theme. Paths also select these
  common themes alongside their existing choices. Rocky Road / Path has simple
  common rocks, flint and rubble on the road and first verge row; no outer rock
  decorations. Grassy Lane fills eligible road cells and two verge
  cells on each side with harvestable long grass only. Grass uses ordinary clearing and regrowth, deterministic cell IDs, and
  the shared land/occupancy gates. One pet hides in the grass of every Grassy
  Lane per owning tile (the row's `hiddenPets`: a cat, dog or chicken chosen
  off the street key; fast fauna cannot seat on the Passing verge). The
  dressing seats it in a grass cell before the grass rows walk, as a
  `guards` record that `spawnInTile` lays on the zone guards' lane; it is
  `hidden` (`HiddenObjects`: still and invisible until the feet reach a
  neighbouring cell, remembered in `save.hiddenDiscoveries`), and once
  caught its seat stays empty through `save.caught`. Old Growth Path has
  mature trees and mushrooms, with no generated stumps or bushes; Haunt lays dark cobbles with the shared dead-tree art,
  headstones and mushrooms. A deterministic third of Haunt headstones have a
  one-cell approach trigger: `PressureTraps` reuses its ghost-plate logic through
  invisible proxies, raising one ghost and saving `pressedPlates` only after a
  successful summon. Flight, safety and nearby-ghost caps apply; ordinary
  headstone taps and nighttime haunting remain active.
  Way of Variety densely fills its road or path
  surface and two verge cells on each side (Grassy Lane's cross-section) with
  deterministic common plants, rocks, pots and barrels, with occasional T1–T2 crop
  plants, copper and rose quartz. It adds no trees; detected trees retain their
  themed appearance. Its approved decorations fill every available verge seat,
  and its habitat requests three ordinary small snakes per eligible tile
  corridor. Snakes reuse the serpent-head artwork and ordinary pursuit; they
  have no segmented-boss behavior. Finds do not block movement. All use existing interactions and shared spawn gates; Grassy
  Lane and Way of Variety intentionally cover their road surfaces.
- Road-variant scenery starts in the first adjacent verge cell. Additional
  authored rows sit behind that first row. All additions and initial guards
  stay within their painted influence zone and at most three cells from their
  road edge, including fallback placements. Paths without ground paint use
  their tree-influence reach.
  Orchard Lane uses only the first verge row; blocked seats are omitted.
  Single-row placement skips blocked seats instead of shifting outward.
- Road-variant verge spawning counts a cell with at most 20% overlap with
  the drawn road band as adjacent (verge cell 1). Cells above that threshold
  are skipped before counting outward, including on diagonals. The boundary
  is inclusive. Existing occupancy, access and geographic spawn gates still
  apply; this does not change the shared road mask or road safety tiers.
- Hedged Lane uses normal street-lamp spacing. Continuous clipped hedge rows
  stand in the first adjacent verge cell on both sides. Lamps occupy continuous
  points half a metre outside the road edge and reserve no cells. Occupied or restricted cells still
  leave gaps; they do not displace hedges away from the road.
- Approved street decorations use `StreetVariants.APPROVED_DECORATIONS` for the
  routes listed in each row. Cell-derived IDs and shared
  occupancy gates keep repeated generation stable. Decorations fill a sparse
  inner-verge layer and a separate outer tree row around the main theme rows.
  Golden-route decorations reserve cells before coin seats to avoid overlaps.
  Purelace, Lyepetal, Radiflor, Bitterleaf, bone fragments, loose flint,
  driftwood and golden bowls use ordinary pickup rules. The bowl is a valuable
  sale item with no active effect. Rare magenta mushrooms emit healing gas;
  green slicks on Slime Trail and Poison Path apply three seconds of poison
  when entered. Dark urns on their approved routes always contain one T3 magic
  item and inflict ten poison damage when opened. Pot stacks use ordinary pot
  loot. These effects are owned by the shared interaction and hazard tables.
- Roadside lights use `StreetLights.VARIANTS`: hanging lanterns for Hedged Lane
  and Trade Row, a wooden lantern for Lantern Row, a tall lantern on Promenade,
  street lamps on Park Path, fire pedestals for Pilgrim/Burned/Fire routes, and
  green orbs on Poison and Confusion paths. Barricade uses warm upright torches. Restoration still owns their light.
  A sign reserves a free verge cell near each section's canonical endpoint.
  Its directions come from actual nearby same-level road geometry and theme
  names; the sign never invents a destination across an unrelated crossing.
- Hedged Lane uses connected 3D hedge walls textured with a leaf-clump mottle
  in the approved clipped-hedge colours, with flowers and no grass clumps.
  Detected satellite trees within three cells get rounded mossy crowns; no
  extra trees are added. Every road variant selects its satellite-tree look
  through `materialLooks.tree`, using rounded mossy, conifer, dead or lavender
  art to match its theme. Other variants retain their two-cell influence;
  Nexus and Home take precedence. There is no separate hedge-strip prop. Mossy, conifer and bare
  trees share the normal three growth sizes; all bare-tree routes use one art
  family. Paralysis and Confusion paths use the large lavender tree. Gone to
  Seed fills one verge with equally sized groups of seedlings, young trees,
  mature pines, dead trees and stumps, in that order. Each group’s count scales
  with road length; seats are two cells apart, leaving one empty cell between trees. Its
  selected shrine occupies the next seat after the stumps. Occupancy and
  safety gates can leave gaps. Small water puddles occupy the opposite verge,
  within two cells; road footprints, crossings and protected cells stay dry.
  It adds no rocks, grass, ferns or scattered trees.
  Chopped trees leave non-blocking visual stumps, including saved planted-tree
  stumps. Underdark ground cover intersperses pale luminous fungus clusters.
- Triple-cap clusters (`toadstool_cluster`, `luminous_bulbs`) are ordinary
  hand-picked `mushroom` plants; only the single big red cap is an axe-worked
  `mushroom_bush`.
- Toadstool Lane mixes small pickups and medium mushroom bushes on the road
  and along both two-cell verges, with occasional giants. A stable per-cell roll
  omits 30% of candidate caps. Ordinary surface caps use one art
  frame; cave caps retain their two frames. Red mushroom bushes use the grove
  giant artwork, including saved placements. Medium clumps use bush chopping
  and cover, yielding one wood and one mushroom; small caps remain pickups.
  Snare Lane paints three cells of dirt on each side, with rocks and bones
  scattered across the strip. It keeps its trapped chest and adds up to 12 seeded scattered
  snares, spaced at least two cells apart. Barricade Road adds up to six
  seeded ground stakes along its verges without adding guard posts.
- Causeway paints rocky ground within three cells of both verges, with water
  pools and dry gaps.
  Whole road cells, diagonal road corners, crossings and protected occupied
  cells stay dry. Pools use ordinary water movement and submersion.
- Medium roads are always **Old Trade Road**, and large roads are always
  **Ancient Highway**. Neither receives road variants, themed obstacles,
  themed guards or variant flora. Both retain road suppression. Selected mapped bus stops off the MD carriageway can retain
  mercenary hiring wagons; LG roads and junctions cannot. Ordinary mapped
  places keep their existing rules.
- Parking footprints feed the tier classifier. Mapped polygons supply their
  exact footprint; retained tagged/inferred aisles use the lot detector's 12 m
  radius, and non-streetside parking POIs its 30 m radius. Lots are Passing,
  except coverage absorbed by Old Stones, which is Calm. A Quarry repaint keeps
  the parking tier. `ROAD_CLASS_LOT_BUFFER` marks buffer cells a lot alone
  contributes; the tier classifier reads it.
- The road is never a refuge and never a lure. `roadClass` derives all safety
  geometry from the vector bands. `ROAD_CLASS_MAJOR_ROAD` marks an MD/LG cell
  only when that group covers at least half of it, which gives runtime warnings
  the same threshold as `roadMask`. Junction bits remain movement geometry:
  `ROAD_CLASS_JUNCTION_EXCLUDE` marks an MD/LG junction's overlap plus 2 cells,
  and `ROAD_CLASS_JUNCTION_SOFT` marks a Small-road junction plus 1 cell.
  Bridge, tunnel and causeway crossings do not create ground-level junctions.
  Spawn eligibility reads the tier field instead: junction surroundings are
  Passing, paths can interrupt them, and the MD/LG street surfaces are Excluded.
  Existing movement rules retain their kerb geometry (`ROAD_CLASS_MAJOR_BUFFER`):
  no hostile steps onto the band, no fast mover enters the buffer, and a player
  standing in it is left alone - the pavement ends a chase, the street adds nothing
  (`test/node/kerb_refuge_sim.test.js`). Above a run (`util.js` speed helper,
  shared with egg hatching) nothing restores, pays or taps and foes ignore the
  player via `unnoticed`. `HabitatSpawns` allocates the base population from
  the winning landcover, Nexus or Road Variant profile before it chooses
  legal seats. Plain roads add no population. The beach path variant (`promenade`) owns
  its metal slimes in `pathFauna`, seated on its adjacent legal ground: one per 300 m of path cells, at most two
  per tile, with stable path-cell defeat identities. Ordinary beach and pier
  populations and other path variants contain no metal slimes. Road Variant `fauna`
  declarations supply local inhabitants. Each Park Path section chooses one of the
  registered butterfly types from its stable section key, and requests 1–3 of
  that type per tile through `pathFauna`. Fragments share the section budget;
  butterflies use legal adjacent verge seats and retain catch identities when
  safety moves their seats.
  Where a species prefers to stand is an `attracts` column (road variant rows,
  `Zones.ZONE_KINDS`, `BIOME_ATTRACTS`, scenic themes and
  `Streets.PATH_LAMP_ATTRACTS`) read by `_seatFaunaOnFavouriteGround`. Each
  species declares an integer count range, currently `[2, 5]`: a seeded quota
  draws the nearest existing positioned animals by distance to actual eligible
  ground, with stable creature IDs breaking ties. Animals already on that
  ground count toward the quota. Each Nexus has its own quota; road families,
  scenic themes, walking-path lamp cells and terrain codes each use their
  tile-wide union. Relocation still respects habitat and the spawn gate,
  retains the original seat if no eligible destination exists, and never
  creates or recovers missing fauna. Evening Major/Medium traffic is a
  reversible presence overlay on generated ambient residents at their original
  seats (`EnemySpawns.busyRoadAllows`, using the existing surface-night
  threshold). It hides without relocation or replacement. Owned pets, summons,
  story residents and finite guards keep their separate lifecycle rules.
  SLOW is a reason inside `_bodyHold`
  fed by `entry.slowCells` (`StreetVariants.SLOW_KINDS`); a new slowing
  hazard joins that map, never a new movement gate. Top speeds are BASE
  numbers: ordinary wild gait, bolt, glide and flee speeds stay within
  `WILD_SPEED_CEILING_MPS` (creature_ai.js; `test/node/speed_ceiling.test.js`
  measures every lane). Retune the row, never add a cap; a hurry (the rout,
  a struck animal) never stacks on a bolt. The hunted crow's retreat hop
  (`CROW_DEPART_HOP`) is the base-speed exception, tied to the hunt's odds.
  Shiny creatures move at 1.5 times ordinary speed; escaping animals use
  1.3 instead. Apply the multiplier after the base pace, never cap it.
  Shiny HP and attack are doubled through `Combat.powerMul`; raised pets
  do not stack their shiny and adult strength bonuses. A shiny foe's elite
  rank (`Combat.ELITE_RANKS`, combat.md) replaces both factors with its row's.
  Whether a foe is an elite is `EnemySpawns.rollsElite`: the eligible kind,
  the id's shiny roll, and never within `ELITE_STAIR_CLEAR_CELLS` of a
  generated staircase (a seat by the stairs keeps its foe, plain; no extra
  draw). Every world enemy spawner asks it — habitat and cave populations,
  lairs and zone guards, finite cave seats, bone caches, container foes,
  nest and fished foes, party extras and rare encounters; a group's
  authored elite is the exception. Deliberately plain: splits, summons and
  illusions (copies of a foe), bounty and story foes, bosses and dev spawns.
  A RETREAT among houses
  (a bolt, Home's rout, wandering off, a pet's shove) runs the ROADSIDE:
  `roadsideRunAngle` (creature_ai.js) bends the away angle along the nearest
  street on the creature's own side, and a retreat step never enters a yard
  (`yardReasonAt` — the gate's BEHIND_HOUSE / PRIVATE) it is not already in.
  A new retreat reason takes that bend, never its own steering
  (`test/node/roadside_run.test.js`).
- Promoted procedural backgrounds use `TerrainLayouts` (`src/terrain.js`) in
  both game and layout lab; `ZoneVariants.placement` caches the configured plan
  and samples it in the canonical POI frame, preserving empty-area reservations,
  spawn gates and per-cell identities through ordinary `ZoneDressing`.
- Zone background palettes leave deliberate open ground: Formal Garden keeps
  its pale-flower and orange rings, while Hedge Garden keeps connected hedges
  without flower-filled plot centers. Orchard keeps fruit rows with clear aisles.
  Decorative palette cuts do not alter coverage, POIs, connections or finite
  finds and guards. Ancient Grove's former bramble seats remain reserved empty
  through its authored material keep chance, so gap grass cannot refill them.
- Marine Meadow (the beach park) repeats a six-cell dune clump: long grass round
  pale sea-flowers with a shell pair on its open side, plus gap grass drawn to
  the clump. Its palm shrubs and driftwood stay in the POI only; background
  palms, driftwood and barrels remain cut.
- Mushroom groves use a Hilbert background with a 60:40 giant-to-small mushroom
  mix. Reduced material affinity distributes giant caps more evenly; the
  repeating 29-cell plan has 133 giant and 89 small mushrooms before exclusions,
  keeping its clearings smaller than the former 33-cell plan.
  Its find guard is a mushroom monster too. The themed surface encounter lane
  scatters individual mushroom monsters across six-cell patches, with a seeded 60% presence roll
  per patch. Seats stay within grove coverage and obey the shared spawn gate,
  occupied cells, defeat ledger and Home protections; they are not shrine guards.
  `MushroomGas` also selects concealed emitters from the grove's existing
  mushrooms using stable plant IDs and the enemy spawn gate. Approaching one
  reveals it and releases a burst; remaining nearby permits another burst after
  sixteen foreground seconds. Picking or burning the plant stops its emission.
- A party meets bigger groups. Zone encounter groups
  (`EnemyHabitats.surfaceEncounterProfileSteps`) record how to make member
  `n` (kind, seat, body); `EnemyHabitats.scaleEncounters` grows them on each
  device to P, the highest party size observed for that encounter. Each device
  proposes the local player plus near peers on this depth (`Multiplayer.partyCount`),
  capped at 32; `group` frames merge proposals by maximum, so asymmetric peer
  rosters eventually agree. Offline P = 1 introduces no extras. A group
  of c ≥ 2 grows to c × (1 + 0.5 × (P − 1)), its fraction rounded up when
  `unit(`${id}:mp:${P}`)` falls under it; a single draws per extra player k
  on `unit(`${id}:mp:${k}`)`: under 0.5 it becomes the world's elite (shiny
  plus `Combat.rollEliteRank`) unless already one or ineligible, else it gains
  a member. Extras are `${id}_${n}` for n ≥ c, seated by the base members'
  own rule against the tile's finished generated occupancy plus the group's
  own extras (never other groups', whose extras arrive in any order), pass the
  spawn gate, are shared-marked and stay dead once caught. The count is sticky
  upward while the tile's entry lives. A rebuilt tile starts from the solo
  world, then reapplies any remembered or newly received encounter count.
  Only completed spawn passes may grow. Loaded encounters announce up to 32
  counts per second within the shared enemy-frame budget, oldest announcement
  first, retrying after ten seconds and on joins/reconnects. Received counts
  for unloaded encounters are bounded to 2,048 records and expire after five
  minutes without refresh; lower or duplicate reports never shrink a live
  encounter. Counts are keyed by encounter ID, surface only. Old clients ignore
  the new frames and retain their previous local scaling until refreshed.
  Garrisons (authored sizes), cave packs and roamers (two-pass canonical cave
  seating) and per-device mints do not scale
  (`test/node/multiplayer_shared.test.js`).
- Spooky Woods is a selectable wooded Grove variant. It keeps Ancient Grove's
  living tree seats, brambles, stone trail and guarded
  starflower, adding bare harvestable trees only in the existing shrine tree
  seats. These use the ordinary tree identity, save ledger and shared spawn
  gate; they are not extra decorative pickups. Dark olive soil covers eligible
  Grove ground without altering roads, buildings or exclusion ownership.
- Nexus coverage: `ZoneCoverage` owns Grove park polygons plus a 15 m outer
  fringe; Grove anchors locate shrines and focal patterns without adding a circular
  influence footprint. The legacy ragged park-ground fringe reaches 6–10 m.
  Old Stones uses a fixed 15 m point-influence radius, without crowding shrinkage
  or boundary noise; Tar Yard retains its existing 22.5–37.5 m range. Other Nexus
  coverage combines its influence footprint with any associated park footprint.
  Coastal park classification still checks for a beach within 30 m; reducing
  ground coverage does not reclassify Marine Meadows. Its ground and declarative layout
  (`docs/data/zone-variants.json`, `ZoneDressing`) replace ordinary terrain paint and
  ambient fill, including procedural residential yard trees; roads and buildings
  remain visible. Ordinary mapped trees yield to Nexus coverage, including its empty cells.
  DeepForest and Gemini crowns supersede generated scenery there, using an
  explicit owning-variant tree species or material mapping when one is defined. Nexus painting and
  quarry coverage preserve all spawn exclusions, including PRIVATE and
  BEHIND_HOUSE; the shared gate still owns its existing POI-frontage exception.
  A connected parking-lane footprint adjoining a church's Old Stones coverage
  becomes part of that same Nexus, retaining its identity and theme without a
  separate Quarry or finite reward budget. Roads, paths and water split parking
  footprints. Parking-lane quarry footprints replace Grove coverage, including
  park interiors and fringe; other Nexus owners and excluded cells retain their ownership.
  If several churchyards touch one lot, the northernmost, then westernmost
  church anchor owns its unclaimed cells. Absorbed lots cannot claim other lots.
  Gas-station influence uses the tar row’s own minimum and maximum radii.
  Cave generation retains the original ground,
  objects and spawn reasons so surface dressing cannot reroll entrances.
  A park's POI becomes its daily grove shrine in place, preserving its name
  and id. An eligible park polygon without a mapped POI receives a centred
  synthetic Grove anchor and the same Nexus coverage; concave outlines and
  holes use the nearest interior centre fallback. Clipped polygons retain
  coverage and their source-seeded theme, but cannot invent a whole-park
  centre or duplicate finite shrine/find/guard budgets. Ordinary PARK enemy
  definitions and the separate biting-plant scatter are removed; Grove
  variants own their inhabitants. Other Nexus chests keep `zoneNexus` and its
  tier bonus. No decorative
  props: every standing piece is interactable or a hazard, one art per
  interactable. Repeating backgrounds can thin selected materials with a
  deterministic `materialKeepChance`; fixed shrine slots and other materials
  retain their positions. Thorn Nexus (Ancient Grove) keeps half its repeated
  bramble seats, covering roughly a quarter of the ground while preserving trees,
  disguised treants and shrine layouts. Nexus mechanics use existing lanes (tar slow, lair tier,
  `ghostsHaunt`, coin-burst ledger, `_storySplashOnce`).
- Sacred Grove keeps its six-cell shrub/tree clusters and quiet open seams.
  It has no authored pressure-plate footpaths or footpath ghost triggers.
- Strip mines use the same cave-in lifecycle on their one-cell outer rim,
  only where the actual shared tier field is Tier 2 calm ground. Each visited
  eligible rim seed has a 60% roll for 1–3 connected rim cells; clusters never
  extend into Tier 3 benches, enclosed interior holes or further outside the
  perimeter. Explicitly calm boundary cells inside the footprint are eligible
  too. Exterior flood-fill distinguishes the outer perimeter from holes, and
  unloaded neighbours never count as boundary evidence. Ordinary hazard,
  transport, private-ground and occupancy gates still apply; tier ownership is
  unchanged. This adds no ambient vent or sinkhole inside the quarry.
- Strip mines grow pickable mushrooms in the leftover cut: after the stone
  rings and Sapphires, each remaining cell rolls its own salt against
  `quarryLayouts.stripMineMushroomShare` (clipped strip mines apply it after
  their crystal/stone/barrel bands), so no earlier material moves.
- Rocky Road/Path also opts into the shared cave-in lifecycle: an 8% roll on
  first contact starts a 2–5-cell cluster with a five-second warning. Two clear
  sections every eight dressing samples leave room for interior collapses. Bounded
  road ownership keeps cells on the route and its first verge; Nexus ownership,
  shared hazard tiers, private ground and occupancy take precedence. Saved pits
  stay inert if their cells no longer belong to eligible collapse ground.
- Haunt adds permanent one-cell maws, alternating route and verge opportunities
  every 70 m. These `ground_hole` records use the shared hazard placement gate,
  connected chasm art, flight protection and safe one-level surface fall. They
  do not deal the underground chasm's separate energy penalty.
- L1 and the surface Nexus rows marked `caveIns` (the Seep tar pits) use `EnvironmentHazards` for hidden cave-in clusters of
  2–5 connected cells scattered across general eligible ground. Their seeds are
  cell-based and materialized on first contact. Any grounded entity (player,
  enemy, animal, pet or NPC) stepping onto a seeded cell starts the whole cluster's
  five-second warning: half-cell cracks, full-cell cracks, then black gaps from
  fallen chunks. Every cell passes the shared spawn gate and occupancy checks.
  Moving bodies sweep their accepted steps so crossing a cell triggers it too.
  AI uses the ordinary hazard detour lane once cracks are visible, and can escape
  the cell beneath it. Flight, including permanent natural flight, bypasses
  contact and avoidance.
  Opened clusters use the connected L1 floor-gap texture and remain permanent.
  `save.caveIns` retains warning progress and opened cells across reloads;
  foreground ticks own the clock. `HazardFalls` owns landing and descent,
  including floor seals and retrying unavailable landings. Temporary sinkholes
  do not compete with these clusters; existing L1 chasms remain unchanged.
  A grounded enemy, pet or charmed creature (`HazardFalls.fallsThrough`;
  never a flier, NPC or hired ally) that ends a creature tick over an open gap (opened cave-in,
  open sinkhole or L1 chasm — `HazardFalls.gapAt`) falls too
  (`HazardFalls.dropCreatures`): it leaves this floor and lands, by the same
  landing search, on the floor below when that tile is already spawned, or is
  gone this session otherwise. A fall is no kill: nothing enters `save.caught`.
  A fallen pet rejoins through `Companions.tickPets` catch-up.
- POIs that are no chest ride existing lanes too: a GATE is two posts round a
  spawn point (`WorldGen.gatePostsAt`, lairs.js `'gate'` tier — one foe a UTC
  day, `DAILY_TIERS`); an INFORMATION board reads a Book page
  (`pageStone`); a bike rack's speed is a reason in the stick-walk
  lane (`_walkRelics` → `steerSpeedMul`); road furniture that is no place
  (`SX_NOT_A_PLACE`) mints nothing.
- Tile rebuilds replace the entry. Decide which state survives and which is
  regenerated; gate spawning on `entry._spawned`, not carried `creatures`.
  Do not cache a final answer from a tile still loading (no `layers` yet).
- Fetch tiles through `fetchTileBuffer`, which resolves the live TileJSON
  template and retries resolution on failure. Bumping a dated fallback URL
  does not repair live fetching. Every network wait runs under `withDeadline`
  (`TILE_FETCH_TIMEOUT_MS` covers a tile's headers and body,
  `TILEJSON_FETCH_TIMEOUT_MS` the template): past the deadline the request is
  aborted and the wait rejects, so a hung transfer fails, evicts and retries
  like any other network failure instead of leaving the entry loading forever
  with no banner; a TileJSON timeout keeps the current template. Every raw tile-store access (`idbGet`,
  `idbPut`, `idbMergeGeometry`) is bounded by `TILE_IDB_TIMEOUT_MS`: a
  stalled open or request is a cache miss that falls through to the fetch
  (the worker's tile cache answers it), the stalled connection is forgotten
  so the next call opens afresh, and a late connection is closed. IndexedDB
  does stall on the load right after a reload; an unbounded, memoised open
  once left every tile loading forever with no failure to retry
  (`test/node/tile_store.test.js`). After the centre is playable, surface rings
  prefetch at most three raw tile payloads ahead through `prefetchTileBytes`;
  decode, generation and spawning remain serial and sliced. Cache hits and
  retry backoff skip lookahead; a newer centre stops the older ring. Repeated
  checks of the same centre and depth retain its unfinished ring and byte
  lookahead while the exact centre entry remains ready and spawned. Replacing
  or evicting that entry still starts a fresh pass for Overpass or recovery.
  Prefetched failures enter the normal tile failure path when their build turn
  arrives. The first surface centre tile runs its deterministic raster steps as
  one boot-priority burst because the loading overlay still owns the screen.
  Every later centre and neighbour returns to the sliced scheduler before the
  map becomes playable. The burst changes scheduling only; cache keys, seeds
  and generated records remain identical.
- `WorldGen.prepareTile` shares a persistent surface-base cache between the
  game and map review. Its key includes the existing shell content version,
  source MVT SHA-256, tile coordinates, cell count, metre frame and review salt.
  The page exposes the same derived version as the worker's `SHELL_VERSION`;
  tool loaders copy it from that page. Algorithm/table changes therefore miss
  older entries automatically, and changed source bytes invalidate only that
  tile. Old versions age out within the same 64-entry disk LRU.
  Records preserve typed arrays, Maps, Sets, shared references and source-layer
  parking edits through IndexedDB structured cloning. Hits skip decode and
  rasterization, then restore geographic-policy registrations for the surface
  and both cave-source grids. Cave entrances, current tree/Overpass bins,
  creatures and player overlays still run afterward. Await each base write
  before callers can mutate it; never persist a live tile entry. Missing build
  versions, denied/quota-limited storage and invalid records fall back to
  sliced generation. Reset this game clears generated and raw tile caches.
- Yield during tile-wide cell/object/polygon passes in `rasterizeTileSteps`,
  including helpers via `yield*`. Keep unsliced post-rasterize work linear.
  A profile's worst-block label identifies the block ending at that yield.
  Street dressing yields within dense line samples and corridor scans, not
  only between roads; sample order, off-tile RNG draws and early stops stay
  identical. Pilgrim corridor scans bound each row to the segment's nearby
  strip before applying the exact distance gate. Street signs reject distant
  road bounds before comparing junction geometry and yield during searches.
  Surface spawn passes select shore and surface treasure from the generated
  grid in bounded chunks before Home/starter overlays. The seeded draw order
  stays shared; the live-ground cull removes records displaced by those
  overlays. Home circle, small-component masks and the live street index are
  also prepared with bounded yields before publishing `_spawned`; preparation
  changes no live terrain or content. Both atomic Home passes reuse that plan,
  with a fresh synchronous plan if Home moved while preparation waited. The final live-state commit remains atomic;
  `spawn commit …` profile counters split its NPC, starter, treasure, saved
  object, fauna, cull and Home work so a remaining stall names its owner.
- Park and beach coverage unions scan conservative polygon bounds including
  their fringe. Footprint cleanup uses numeric local cell keys; preserve its
  insertion, component traversal and bridge tie order because later ownership
  arbitration depends on the ordered result.

Tests: `world_frame`, `worldgen_dedup`, `traps`, `lairs`, `spawn_roads`,
`road_junctions`, `spawn_rebuild`, `tile_url`, `tile_build_blocks`, `street_variants`, `zones`,
`chest_tier`, `daily_crates`, `density_pois`, `spawn_class`, `guard_groups`
(`test/node/*.test.js`).

The approved wall material source and cap colors live in
`src/floor_wall_materials.js`. Both the game and fabricated floor viewer use
these profiles and the same terrain generator. L5 generates no walls; its
fungal wall sample remains available only as an art stress test. L2 uses the
approved lighter Abandoned Mines wall material while retaining natural-cave
terrain and authored-area rules. This changes floor assignments, not saved
ledger keys or progression gates.

## Spawn precedence

Commercial default ground uses the shared hedge lattice for bushes and pot
pillars. Connection tuning belongs to `HEDGE_WALL_PCT` in `worldgen.js`; it
changes whole wall segments while preserving pillar spacing and open interiors.

For generated area content, precedence is **exclusion → suppression → Home →
Nexus → road variants → landcover**. Exclusion and suppression are eligibility
constraints, not competing themes: no area owner bypasses them. Saved/player-owned
placements, physical building footprints, and location-bound story/landmark
placements retain the ownership rules below; ordinary area filling must not
replace them. Home admits its curated starter placements rather than incidental
landmarks from an underlying theme.

The implementation keeps eligibility and ownership separate: `WorldGen.isSpawnCell`
applies exclusion/suppression by spawn class; `WorldGen.variantOwnerAt` resolves
Home, Nexus and road ownership (no owner means ordinary landcover). Per-player
Home filtering is applied after deterministic generation. Runtime theme effects
use `WorldGen.zoneAnchorAt(entry, index)` for the winning Nexus anchor (or
`null` when Home, a cave reservation, or another owner wins). Habitat resolution
uses the same owner without reinterpreting coverage. Both `coverage` and legacy
`idx` masks are resolved centrally. Road presentation uses
`StreetVariants.indexFor`; raw generated coverage/index data is retained for
shared generation and underground inheritance, not runtime priority decisions.

After surface ownership is resolved, the live Home overlay discards complete
four-connected Nexus/road-variant remnants smaller than
`WorldGen.MIN_VARIANT_CELLS` (16 cells; exactly 16 stays). Count footprint cells,
not objects; different Nexus anchors and road variant codes count separately.
Discarded cells lose generated content, theme effects and themed pavement,
returning to underlying terrain without exposing a lower-priority variant.
Saved/player-owned content and physical roads remain. Generated masks and
underground inheritance are unchanged. A component touching a tile edge is
retained because its full extent is unknown; do not discard a cross-tile variant
from one tile's partial count. Spawn-class-specific suppression is still an
eligibility gate, not a universal subtraction from variant area.

A prop whose interaction births creatures is placed only where those births can
succeed: the prop's cell must pass the creatures' own spawn class, with enough
free seats in the reach its runtime planner searches. Forest hives
(`WorldGen.HIVE_SPEC`) therefore stand only on Core or Calm forest, because
their bees are `fastEnemy` and Passing woodland refuses them. A hive placed
there could never seat its swarm, so every tap would answer "No room around the hive."

Higher-priority placements and their access space take precedence in this order:

1. Saved player-owned objects, Home and story placements. Preserve saved ids and
   progress; a conflicting generated story placement finds a valid alternative
   rather than moving or deleting a player-owned object. The first ordinary wreck the player repairs becomes Home at
   the selected site. A mapped house retains its original cells. A wreck on open
   ground gains a 2×2 footprint, or its single seat if adjacent land is occupied.
   A later Home move can adopt a building within three cells or use a clear 2×2
   site. `clearHomeFooting` removes incidental clutter only:
   existing building cells, objects and outlines are never erased for Home.
   Starter supplies, the soil plot, pond, softwood, enemy distance bands,
   55 m Hammer chest, 75 m Throwing Spears stack and 155 m Golden Drake runner
   use the initial GPS fix. The save keeps that point in `starterCratesAt`
   across repairs, Home moves and reloads. Offline and simulated starts use
   their settled map origin. `HomeVariant` reserves a 100 m surface circle
   around that same point for non-creature terrain/props/traps/lairs (clearing
   ambient creatures only inside the inner 50 m doorstep circle on Casual and
   Adventure, and leaving creatures untouched on Hard). It overrides road,
   Nexus and ordinary biome content with the curated starter area: Tilly and
   other unlocked story neighbours, the arriving starter chicken, starter
   supplies, Hammer chest, Throwing Spears, Golden Drake and authored starter
   placements. On Casual and Adventure, hostiles are hidden in `0–100 m` and
   demoted to `slime`/`mini_slime`/`goblin_runt` in `100–250 m`; on Hard,
   `0–100 m` demotes without hiding and `100 m+` uses regular bands. Legacy
   `pestAmnesty` and `quietHomeM` are retired. Player possessions and mapped buildings remain. Physical roads
   keep their geometry and safety rules but lose their themes inside Home.
   A live street-index copy uses the same boundary intervals as Nexus road
   suppression, including paths; pavement, labels, stories and hot-road effects
   read it through `StreetVariants.indexFor`. Shared generation reads the original.
   Ground inside the circle reverts from variant terrain to `variantBaseGrid`
   once per cell (`_homeGroundRestored`): the starter pass paints between the
   prepare and final passes, and its paint can equal the variant's own ground.
   Apply this per-player overlay after shared generation, retaining the
   original grids, dressing and zone metadata for cave generation and stable
   spawn identities. The floor viewer uses the same overlay and starter placers.
   Easy's chicken waits until `Quests.starterAllDone`. Its legal offscreen
   entrance stays inside the creature simulation bubble, and normal wild-animal
   home bias carries it toward its near-Home destination. `starter.chickenArrival`
   pins its identity and entrance; `starter.chickenArrived` records first entry
   into view. The ordinary caught-id ledger prevents a second bird after capture.
   Incidental chickens in the Home fauna circle also wait during the lessons.
   Hard's slime greeters retain their immediate seats. All difficulties supply four
   edible berry bushes near the starting fix. The planner prefers open cells
   three to four cells out and spreads the bushes around the player. The save
   keeps their locations and harvest identities across tile rebuilds.
   Until the first road weapon is chosen, the starter relic chest offers tools
   rather than Sword, Bow or Staff, so it cannot pre-empt that introduction.
   The starter trail has three crates: nine potato seeds, nine Rock and nine
   Wood. There is no rock-seed crate or loose material scatter, including the
   former material piles in and around Home. The potato crate seats first,
   within `STARTER_DOORSTEP_CELLS` of the initial location. The unopened
   starter relic chest has a dotted trail from reachable ground near that
   location (`Starter.trailPaths`), with supply crates along the route.
   The Rock crate stays within the opening screen's circular inset whenever
   legal ground is available. A farther route seat moves to the closest
   eligible cell without changing its id or remaining contents. If rebuilding
   or moving Home later would clear a starter chest, `clearHomeFooting`
   hands it to `Starter.reseatStarterChest`, which picks the nearest legal
   cell (doorstep radius first for the potato crate) and lands on the same
   cell after every rebuild (`starter_doorstep_crate.test.js`). The soil plot
   (`Starter.carveStarterPlot`, frozen in `save.starterPlotAt`) is a 2x2 of
   tillable grass chosen nearest the anchor through the same gate, off Home's
   footing, the saved wagon's house and the firepit (read from the save: a
   fresh tile build runs the carve before either is stamped back into the
   grid), and repainted at the same cells on every rebuild. Only a plot the
   player has worked (a bed, crop, tree, rock or fire on one of its cells) is
   repainted unconditionally; an untouched plot whose cells would no longer be
   chosen (a prop now standing there, a widened road band) is chosen again
   while the ladder still guides and dropped after, so the starter arrow never
   points at soil nobody can till. The firepit keeps off the plot in turn
   (`Starter.onStarterPlot`). Supply ids retain suffixes 1, 3
   and 4 so old opened crates stay spent. Picked former satellite piles deduct
   their known three items each from the replacement crate. A picked main pile
   retires that material group: old saves recorded no quantity and that pile
   could have held three, six or nine, so no remaining stock can safely be
   inferred. Hard mode removes supply crates while retaining the relic chest.

2. Building-related objects: entrances, building rewards and frontage objects.
3. Other place-specific landmarks: named viewpoints, wells, cave entrances and
   similar location-bound features. Incidental mapped trees, shrubs and poles
   are ambient fill, not landmarks merely because they came from OSM.
4. Nexus variants, including their deliberately empty layout cells.
5. Road variants, across their defined corridor and verge, including
   deliberately empty gaps. The claim reaches two cells past the road band
   (`StreetVariants.TERRAIN_VERGE_CELLS`) for ownership and placement priority.
   Overlapping roads partition cells by the nearest centerline, with stable
   road-key/variant ties. Plain intervals compete as well. Terrain, reserved
   variant codes, story marks, props, hazards, rewards and relocated encounter
   seeds all respect that same partition, including dressing beyond the reserved
   corridor. Initial lair members remain in their source road's variant; ordinary
   movement afterwards is unchanged. A bounding-volume tree and memoized cell
   queries avoid scanning every road for each spawn candidate.
   Direction signs sit 0.2 cells outside the vector road half-width, trying
   either side and claiming the cell containing the post. Blocked seats are
   skipped rather than moving the sign farther from its road.
   Small-road themes also paint ground beneath the road and within their
   configured verge: two cells by default, Orchard one cell of grass,
   Pilgrim two cells of Old Stones churchyard ground, and Snare, Barricade and Thorny
   three cells. Old Growth, Grassy, Spider and Poison path themes opt into forest,
   grass, cave floor and wetland buffers respectively. Other paths retain
   source ground. Water, buildings, Nexus coverage, access exclusions and
   major-road buffers are protected; cave generation retains its original
   substrate snapshot.
   Generic roadside rocks
   belong only to normal (non-variant) streets and yield throughout variant
   coverage, even when sourced from the same road. The original rock substrate
   remains available for stable cave entrances. Buildings,
   piers and other land-access exclusions keep their paint. Nexus variants
   override road variants where they overlap; the physical road and its
   safety restrictions remain intact.
   A stable roll per ordinary mapped wreck converts 1 in 100 eligible houses
   on Casual, 1 in 40 on Adventure and 1 in 20 on Aaarrrggghhh. The nearest
   physical road must be Small or Medium, its edge within five cells, with
   legal ground for the hive's enemy within four cells of the house. A nearer
   path or Large road rules out the house, even when it shares a Small-road theme.
   Houses on restricted ground and buildings with explicit access restrictions
   remain ordinary wrecks, including buildings smaller than a map cell.
   The same house keeps its roll across tile rebuilds and difficulty changes.
   Nexus sites, Home and restored or claimed buildings keep their ordinary role.
   Cave generation reads the original surface house.

   Small-road variants share six surface hive designs. Vegetated roads host
   Briar Nurseries (hostile plants), Burned and Pottery roads host Cinder Kilns
   (fire slimes), and Pilgrim, Rocky and Haunted roads host Wayside Crypts
   (skeletons). Toadstool and Causeway use Mushroom Houses (mushroom monsters).
   Snare, Goblin Gang and plain Small roads use Goblin Stockades (goblin runts).
   Trade roads and all Medium roads use Tollhouse Hideouts (thieves).
   Destroying any of them reveals the original repairable house. Older saves
   retain cleared or restored Toadstool Lane houses at their original cells.
   Goblin Gang Street is a Small-road
   variant with compact sections up to 250 m. Per street key in a tile, six
   stacks target 30 breakable barrels. Fragments share that decoration budget;
   blocked seats reduce the count. Goblin runts use the regular density and
   pack rows described above (`LAND_ENEMY_MUL = 2.4`, Adventure `lairGuardMax = 4`,
   and `streetGangShown = [0, 1, 1, 2, 2, 3]`), independently of the barrel stacks.
   Berry Lane (a Small-road row) and Berry Trail (a path row) line both
   verges with bushes of every kind (`BERRY_LANE_BUSHES`: shrubs, berry and
   poisonberry bushes, and occasional brambles), one sample a
   cell with a quarter left empty; `GOLDEN_BUSH_SHARE.street` (one in
   fifty) of those bushes is the golden berry bush, and every other ambient
   bush the world seats (the biome scatter, yards, park pads, mapped tree
   rows and plain verges: `WorldGen.ambientBush`) rolls it at `.wild` (one in
   a hundred and fifty) through `goldenBushCrop` (items.js) — one salt, so
   the wild roll is a subset of the lane's; authored zone, hedge and thicket
   pieces never roll it. A goblin runt post every 40 m, a
   third of them held (`BERRY_RUNT_CHANCE`), requests one `street_berry`
   resident behind the bush row: one ambusher that hides in the
   nearest bush.
   Berry Lane and Berry Trail share two bush rows on each side and one exact
   cell-seeded mix: 48% ordinary shrubs, 25% berry, 15% poisonberry, 10% bramble
   and 2% goldenberry, with no second golden promotion or yellow flowers.
   Berry Trail retains its giant-bear encounter behind the bushes.
   Pottery Road (a Small-road row, sections up to 250 m) lines both verges
   with two ranks of generated clay pots (`VERGE_ROWS.pottery`): one sample
   a cell without random gaps (`POTTERY_GAP` and `POTTERY_BACK_GAP` are zero).
   The front rank uses the first verge cell; the back rank uses the second.
   A third row places pots directly on the road every two cells. All use
   the shared reward gate and road safety rules. No guards and no
   POI: a pot is a smashable
   prop (`CLAY_POT_LOOT`, a coin a quarter of the time). It is the only
   street that stands clay pots.
   Trade Row (a Small-road row, sections up to 250 m) lines both verges with
   generated wooden barrels the same way (`VERGE_ROWS.trade`,
   `TRADE_BARREL_GAP` 30% left empty, directly beside the road on the reward
   gate) and requests a thief and two runts through
   `StreetVariants.CREATURE_REQUEST_RULES` every 25 m (`TRADE_GRUNT_STEP_M`), two thirds of them
   held (`TRADE_GRUNT_CHANCE`), a cell behind the barrel row on the fast-foe
   gate (Core or Calm ground).
   Overgrown forest roads add extra encounters beside the usual plant guard,
   each a row of the variant's `extraEncounters` rolled from the stable street
   key: a sounder of two wild boars on every overgrown street, and a Giant
   Bear on one third of them. Each selected encounter attempts one finite post
   per owning tile (its own row in `StreetVariants.CREATURE_REQUEST_RULES`). Geometry
   fragments share the post; occupancy and the fast-enemy safety gate can
   prevent placement. Each request declares its own species; building-family
   selection never re-themes the boars or the bear.
6. Ambient fill: ordinary plants, rocks and generic scattered content.
   Forest landcover scatters pine only; wooded park characters scatter maple
   only, from their `BiomeProfiles` rows. Both mark `treeSpeciesFixed` so
   the near-home softwood overlay preserves their habitat. Species changes
   do not consume random draws or move trees. Residential yards keep their
   mixed maple/pine selection. Imported ordinary trees on forest cells become pine.
   Authored park/Nexus coverage excludes ordinary imported trees and keeps
   its own tree choices; fruit trees keep their species. Outside forests,
   mapped trees retain their original mix.
   Fruit-tree species roll once per stable cell through `fruitTreeSpecies`.
   Planted rows (orchard landcover, Orchard streets, zone dressing) draw a
   Worldpeach one time in `PEACH_ONE_IN` (50). Orchard Lane additionally assigns
   oranges to a separate one-in-50 slot, retaining existing peach cells and
   leaving other orchard sources unchanged. A standalone fruit tree (an
   `individual` OSM-mapped or DeepForest-detected tree in the sidecar bins)
   is the lone rare find and draws one in `PEACH_ONE_IN_LONE` (10); the
   DeepForest classifier's own apple/peach label is never used.
   Tree-bearing street variants declare their timber species on the variant
   row: Overgrown uses pine and Orchard uses maple alongside its fruit trees.
   Street timber also marks `treeSpeciesFixed`, so its type stays consistent
   through the starter area. Unfixed trees keep the existing near-home pine rule.
   Live Gemini crowns are fetched for the player's current z18 tile by
   `Geometry` (`src/geometry.js`) from the multiplayer relay's HTTP origin.
   Each success is permanent shared server evidence, with origin/schema-scoped
   IndexedDB copies; failures retain existing trees and retry with backoff.
   The request never blocks base geometry. `WorldGen.warmGeometry` refreshes
   the surface through serialized detached rebuilds when its observed coverage
   changes, including movement within one z14 game tile. Deferred/failed
   rebuilds retry; an underground response never installs a cave as a surface.
   Within successful coverage, including an empty result, crowns replace
   imported static/Overpass trees and ambient ordinary/yard timber. Detected crowns supersede generated scenery, including Nexus and street
   dressing. Explicit variant `treeSpecies`, tree material replacements and
   tree looks apply at the final seat; without a mapping, the detected type stays.
   The hedged lane extends its influence three cells from the road edge and
   applies the rounded mossy-tree look to detected trees without adding trees
   or changing their detected species. Nexus and Home ownership still win.
   Mapped species are fixed against the near-home overlay and drop the source
   crown tint. Buildings, planted/player trees and hard placement gates remain
   authoritative. Outside coverage the existing sources remain. Conifer maps
   to game pine and broadleaf to maple with `treeSpeciesFixed`; unknown uses
   the existing seeded mix. These are crown-center estimates, not trunk surveys
   or exact species identification. Gemini trees work independently of
   `?deepforest=on`; `?geometry=off` disables their use and requests. Sandbox
   and test modes never warm the geometry service.
   Residential yard trees are ambient fill: while the DeepForest
   layer is off (enable it with `?deepforest=on`), each residential polygon
   seeds random-sized trees from the `T.RESIDENTIAL` `yardTrees` row
   (`BiomeProfiles.yardTrees`). They seat after every older object and wild
   plant, obey the residential spawn gate like the yard flora, and yield
   their cell to any mapped or detected tree from the tile bin.

- Hard terrain, land-access, road-safety and accessibility rules are prerequisites,
  separate from priority. Higher priority does not bypass them. Any authored
  terrain-carving exception must be explicit and confined to its existing rule.
- Resolve area ownership before ambient fill. All lower-priority producers,
  including later scenic, Overpass and runtime passes, respect the same full-area
  reservation. Protecting only occupied object cells is insufficient: a variant's
  empty lanes belong to it too. A higher-priority object can occupy a variant
  area; its presence does not release that area to ambient fill.
- Building-footprint taps resolve the cell’s owner across loaded tiles; the
  nearest-building fallback applies only to footprints without ownership.
- Area ownership and object occupancy are separate. Inside the winning area,
  objects still obey collision and access rules. Reserve a large object's entire
  declared footprint (a 3 × 3 shipwreck is one interaction), not just its anchor.
- Authored guards, finite finds, shrine gifts and tide pickups belong to their
  declared feature and retain their own budgets and placement rules. Generic
  traps, treasure and rooted enemies respect variant exclusions; a variant's
  own content does not use the ambient-fill veto. Fauna retain their intentional
  ability to share interactable cells and their terrain/road restrictions.
  Nexus coverage also excludes ordinary beach bottles, tide reservations and
  generic fauna. Within it, `HabitatSpawns` supplies the variant's declared
  fauna; arrangement stays within the winning owner. Underlying landcover
  and generic shoreline rules do not supply an additional population.
  A path crossing a Nexus retains its own path-generated content; this
  exception never admits ordinary road or biome spawns.
- Resolve equal-priority generated claims using stable world-space feature keys
  and buffered geometry, never iteration order, tile-load order or save state.
  Apply saved-player changes as overlays without rerolling the generated world.
  If an authored footprint cannot fit, use its deterministic eligible fallback
  or report a shortfall; never spill it into forbidden or higher-priority space.

### The first onward wreck

`Starter.tickIntroductions` reserves a reachable unclaimed wreck beyond the
starting ring (`> 250 m` on Casual/Adventure; `> 100 m` and `homeAllows('thief')`
on Hard).
The reservation stores only `starter.thiefWreck` (the building identity and
stable authored lair id). `Starter.introductionLair` holds that candidate until
`trail.firstWeaponClaimed`, then substitutes the fixed one-member
`Lairs.GROUPS.starter_thief` formation through the residency candidate overlay.
The regular garrison's spawn exclusions, seats, sleep/wake cycle, theft and
caught-id defeat ledger still apply. Reserving an already awake wreck removes
its ordinary resident guards so they cannot appear early or duplicate the thief.
A tile rebuild reconstructs the same encounter rather than saving an enemy.

### Village residents

Arrival polls build tile occupancy only when a missing, due resident has a
usable anchor. Offscreen retries and housing decisions still read current
membership and save state on every poll.

Village neighbours have fixed wander centres. Memory-driven arrivals prefer
the starting GPS location, choosing legal cells as far from the existing village
pins as possible; story neighbours share that spacing rule. `save.npcVillagePins`
retains legal wander centres across tile rebuilds, so existing pins stay put when
more people arrive. A newly blocked pin is replaced by another legal seat. Ordinary waiters stay outside the starting area's inner ring with
enough space for their four-cell wander radius. Waiting near another restored
roof does not reserve it. Named-zone keepers and special story arrivals keep
their authored places until eligible to move.

Neighbours stay out of buildings, the player's Home and restored houses
included: nobody is seated on a footprint or in its one-cell building moat,
and the step test never lets a neighbour in from outside. One found there
anyway (a footprint stamped under them, an older save) walks out along the
shortest route through the building to the nearest cell the NPC spawn gate
would seat them on (`NPC.tick`'s walk-out, bounded to twelve cells), and that
cell becomes their wander centre when the old one is inside or out of reach.

A restored **plain** house becomes available only after its delivery discovery
(`Delivery.isSatisfied`). Nobody moves in by timer or priority: the player
offers the roof. While a delivered, unclaimed plain house is loaded,
`NPC.homeOffer` names the one nearest a live, unhoused, unwounded neighbour,
and that neighbour's talk carries an "(offer home)" choice (`NPC.interact`; a
peddler's talk adds "Trade" beside it). Taking it runs `NPC.offerHome`, which
moves them in at once and answers in their housed voice (Tilly's own thanks,
otherwise `NPC.MOVE_IN_LINE`). The transient stranger is never offered a roof;
Maud is after her rescue reward. Talking still records `save.npcMet`; absent
pending records cannot create a resident. `save.npcHomes` owns the
one-resident-per-house assignment, identity and safe outside wander centre,
plus the actual house position; `NPC.houseNeighbours` only replays those
saved assignments, so reloading reconstructs a resident without needing
their origin tile. Seats prefer the renderer's source doorway
when available, otherwise safe nearby cells within four cells of the house; a
house with no safe seat is not taken. Movement keeps the four-cell leash and
asks the live NPC spawn gate on each step. The resident's portrait marks the
house (`Render.residentPlaque`) and heads its furniture dialog.
The player Home and specialty buildings never accept NPC assignments.
The first plain house requests a potato. The Delivery Fort accepts each order
on behalf of its household. Completing an order opens that house to NPCs.
Trying to move Home onto an occupied NPC house is rejected with a message asking the
player to move elsewhere; the resident and furnishings remain untouched.

### Furniture

The retired portable workbench is removed from inventory and placed furniture
during save normalization, with the migration persisted. Workshop buildings
provide crafting instead.

Furniture is durable player property in `save.furniture`, exempt from history
trimming. Each one-cell record stores item identity, a cell-derived id, world
position, `PlacedFloor.stampDepth` depth, flip and optional Home `houseKey`.
Floor lamps, owl statues, clocks and planters occupy one floor cell. The stock
floor lamp retains its upright proportions; all seven owl, clock and planter
tiers use generated 24×24 exports. The furniture manifest maps both legacy
and tier frames to these exports; source masters and crop provenance live in
`extra_assets/inactive/assets/Objects/Furniture/source/generated/`.
`PlacedFloor.restoreFurniture` overlays it into normal `entry.objects` after
saved barricades on both surface and cave loads. Surface loading first calls
`ensureStarterTrailerObject` to stamp synthetic Home ownership, then derives
`houseKey` from `PlacedFloor.homeCell` during reconciliation. Missing ownership
grids never authorize indoor abilities. Saved claims remove generated
clutter, preserve the containing house, and survive Home's footing sweep.
Generated snapshots remain unchanged. Live `spawnCells` join `spawnOptsOf`
occupancy without changing its generated set, so pickup releases only the
furniture claim. Starter story seating and reward seats also respect saved pieces.

`Furniture.recompute` is the sole writer of `save.houseLuxury`, a map from
house key to `{ score, footprintKey }` (the footprint key is Home-only).
Consumers use `Furniture.luxuryOf`, which adds the Blessed Site’s 50% bonus
for a plain house or adopted Home. The saved score remains the furniture total,
so reloads and repeated reconciliation cannot compound the bonus.
Saved indoor furniture contributes catalog tier squared (1/4/9/16/25), or its
metadata `luxury` override. Outdoor and cave furniture contributes zero;
one record counts once even when its future footprint spans several cells.
Placement, successful pickup, Home move/adoption and load recompute the cache
through `PlacedFloor.furnitureIndoors`. Tile overlays validate ownership after
Home stamping. Each record retains its validated `houseFootprintKey` so tile
eviction does not erase luxury; unloaded geometry cannot authorize an ability.
A new Home location invalidates that association even when its synthetic id
is reused. Inactive Homes score zero. Reconciliation also refreshes luxury
quests and banks newly reached milestone memories through the discovery ledger.

Occupied NPC houses accept furniture by tapping their roof, walls or owned
footprint with a furnishing selected. These exterior attachments live in
`save.houseFurniture[houseId]`, separately from floor placements: they neither
reserve ground cells nor enable furniture abilities. Each house keeps four
items, ranked by `Furniture.itemLuxury` (the same tier-squared or override
rule). A higher-scoring fifth item replaces the weakest furnishing and returns
it to the bag. Equal or weaker items remain in hand; a full return stack
refuses the transaction before consuming the upgrade. Pickup verifies inventory
acceptance before removing an attachment. The player's indoor furniture and
its luxury remain independent and retain their existing floor-placement rules.

Placement uses `placeOnEmptyCell`: any owned Home floor cell, including its
anchor and doorway, or ordinary open ground accepted by `isSpawnCell` with
`spawnOptsOf` and the `minor` class. `homeInside(x,y)` shares the exact building
ownership lookup with the default player-feet query. Other buildings, roads,
water, planted/tilled cells, traps, the Home firepit and occupied footprints
refuse placement. `SpawnOwnership.footprintCells` owns overlaps; fires, traps,
barricades and reward seats cannot reuse a furniture cell. A planter is the
sole crop exception: it supplies tilled soil on an owned Home building cell,
without adding the building floor to the tilled set. `save.planted` holds the
normal crop record plus `planter: furnitureId`; watering, growth, pests and
harvest use the ordinary Crops paths. Held crop or flower seeds plant directly;
empty hands open the planter dialog. Tree saplings still require field soil.
Planting rechecks Home ownership and refuses outdoors. Harvest leaves the pot;
pickup refuses until its crop has been harvested.

While the player is inside Home, its building tap handlers defer to held or
placed furniture on Home floor cells. Exterior roofs/walls and other buildings
keep architectural priority. Furniture stays in the normal render list so
near walls can occlude it. Pickup grants and verifies one inventory item before
removing property; dialog pickup and flip callbacks explicitly persist.
Multi-cell footprints and per-tier sheet frames remain later phases.

### First Home

A new save starts without a Home. The first repair adds a plain house to the
restoration ledger. Choosing **Move in** at a repaired, unoccupied house
records its id in `save.firstHomeId` and `save.starterShopId`. Its saved
position and footprint survive tile rebuilds and reloads. Moving Home later
saves the new building's id and position. The elevator follows Home and
can return there from underground even when its surface tile is unloaded.
The original repair remains in the
restoration ledger. Existing saves retain their Homes. A ruined castle offers
its restoration after the player has moved into their Home.

Moving in places the firepit on the open perimeter cell nearest the street-facing
door of a mapped house or one-cell cabin. A blocked doorstep can put the firepit
along another wall. Its cell is saved, and the doorway still faces the road.

## Schoolyard game flags

`schoolyard_fields.js` joins connected SCHOOL ground across loaded tile seams
and places one flag near each field's center, on a cell allowed by the shared
reward spawn gate. Buildings, roads, private land and occupied cells are
excluded. Fields touching unloaded edges wait for their surrounding map data.
The seven-cell-wide play area uses reachable safe field cells around the flag;
small fields without nine playable cells are skipped. Placement is deterministic
from terrain and occupancy; flags and active rounds are scene overlays rather
than saved world objects.
Occupancy queries skip empty regions and reject distant single-cell objects
against cached field bounds. Larger footprints retain the canonical cross-tile
expansion. Relevant placements and removals are read live, so cached regions
never freeze the board's occupancy.
