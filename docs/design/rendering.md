# Rendering, lighting and streets

Rogue is the sole active map-art profile, including normal URLs without an
`artTrial` query. Old profile URLs do not select an alternate renderer.
Inactive exports and profile tools are archived under `extra_assets/inactive/`;
visual reviews must resolve current runtime textures instead of hardcoding
legacy asset paths. The reference inventory is `tools/asset_inventory.js`.


Detail doc for projection, sprite seating, performance, lighting and street
restoration. The root `CLAUDE.md` owns the overview; read this before changing
rendering, lighting or street mechanics. Camera and art geometry live in
[docs/art/map-perspective.md](../art/map-perspective.md).

## Player robe colour

Reflect stores one of `Multiplayer.COLORS` in `save.playerColor`. Farmer, all
four callings and the mounted sheet have a separable cyan cloth palette:
`#349aa4` shadows, `#4ebcb9` midtones and (runner only) `#6cd8d5` highlights.
`PlayerRobeArt.bake` reads each loaded PNG once and builds all ten texture and
directional-animation variants with `recolorEnemyPixels`' exact `colors` map
and `preserveUnmapped`. Skin, hair, tools, metal, mount, alpha and frame geometry
stay unchanged. `_syncPlayerSkin` selects cached art without pixel reads or
texture creation during movement. Dragon form keeps its own art. A future
sheet with no separable cloth palette falls back to whole-sprite tint; none
of the current sheets needs that fallback. Conditions still tint over the robe.
Name and colour changes share multiplayer's persistence and fresh-hello path;
offline colour edits never connect the player. Peers use the same cached farmer
robe variants; calling choices remain local.

## Selected world artwork

The effective `ASSETS` registry after `RogueObjects.install` owns map artwork.
`ROGUE_PROP_PROFILE` replaces the foliage, container and fixture keys used by the
renderer; reviews and inventories must load that installer before resolving art.
Trees and minerals also pass through `WorldArtProfile.spec`, the Rogue object
resolver. Mineral seams and berry fruit are baked through the same callbacks in
both the game and the review exporter.

Selected world and item atlases remain shared texture sources where the Rogue
registry retains their logical keys. `ArtAtlas` registers those aliases using the
master sheet's shared Phaser `TextureSource`; generated `frameRects` preserve
local frame numbers and dimensions. The master alone owns source destruction.
`tools/build_selected_world_atlas.py` and `tools/build_selected_items.py` rebuild
those retained atlases. An atlas source does not select an alternate art profile.

Container and mushroom alternatives use stable object identity, while terrain
uses stable world-cell variants. Crop growth, berry remnants, tool tiers and loot
keep their gameplay owners. Never use art replacement to change placement,
quantities or saved identities.

## Rogue Adventure map artwork

Rogue Adventure is the game's sole map-art path under the
[overworld scale direction](../art/art-direction-brief.md#overworld-scale-and-interaction):
approximately 7m terrain and tap cells, with appropriately exaggerated props.
Open `http://localhost:8000/index.html` for normal geographic play, or add
`?sandbox=true` for the authored test world. No art-profile query is required;
legacy art-profile parameters do not choose another renderer. Evaluate textures
as seven-metre areas rather than subdividing the map to match close-up source art.

Grass and parks use village grass; public residential land retains its light
slate; forest and orchard use jungle grass; farmland uses olive soil;
wetland uses dark olive soil; sand, water and civic/commercial/industrial ground
use the corresponding sand, water and stone families. Piers retain their existing
deck over water. Ordinary RA roads use the sparse cobbles described below,
several to each 32px/approximately 7m cell; these are texture details,
not smaller gameplay cells. Special pavement identities remain unchanged.
Roads keep their vector widths and inherit the existing source
landcover/theme lookup beneath it. Polygonal buildings retain their architecture
and existing inferred ground. Houses use the shared 3D footprint renderer and
latest normal house scheme, including restoration, heading rotation and open-roof
Home; RA facade images are not loaded or substituted. Canvas keeps the normal
building fallback. The Rogue profile uses the reference-selected jungle canopy
families (also used by the village reference), stone lamps, plain rocks and
paired stone down/up access. The approved RA prop profile replaces foliage,
chest/wood/pot frames, fixtures and all eleven shrine frames through
`ROGUE_PROP_PROFILE`. Retired profile assets and builders stay in the archive.
All ore, gem and flint rocks in the Rogue profile use the default reference
stone as a 2D sprite, including underground. Native-pixel colored veins and
crystal facets are baked once on asset load by `RogueObjects`; these rocks
bypass the low-poly mesh pass and retain their material and mining yields.
`tools/build_ra_prop_profile.py` combines reproducible flora, container and fixture
exports into asset, icon and seating registries. Inventory/offer icons use these
same sheets; atlas aliases and old palette callbacks are replaced, not layered.
`ArtAtlas.register` respects the current asset owner, so a shared atlas finishing
first cannot recreate an obsolete alias while a replacement sheet is loading.
The revealed mimic uses an exact runtime palette matching the T2 chest’s
orange wood and dark metal, with pale teeth. Its roster `artScaleRef: chest`
uses `SpriteLayout.CHEST_SCALE`, so opening the disguise does not enlarge it.
Elevators retain their broken/repaired behavior in a separate 24×36 sheet; the
grove votive uses the same 36px frame and display scale as other shrines.
Waystone frames (both states) and the scope clip only their bottom ink row at
texture load through `frameCrops`, with matching seating bounds. Their source
art and dynamic contact shadows are preserved.
The clipped hedge and procedural hedge-wall use the shared richer RA olive ramp,
with darker side faces and retained leaf shading. Crates keep their existing 3D
materials; broken pottery is unchanged. Rock material exports update only the
reviewed plain/iron frames and preserve every crate slot. Access replacements
also apply underground. Bushes preserve their eight source frames with an RA olive
palette export; ordinary and urban shrubs resolve through the planted-pool path
to that rounded 24px bush, while named brambles, palms and authored hedge rows
keep their explicit appearances. Berry overlays retain distinct fruit colours. RA wrecks
keep the shared collapse geometry with desaturated, lower-contrast earth/olive
materials baked into two cached sheets at startup, not during movement. Other
building exteriors use an RA-only muted earth/olive treatment: authored shells
and fallback/open-Home walls apply it in their shader; procedural castle and
temple masonry use the matching colour mapping. Geometry, material detail and
functional light colours remain intact. Growth stages retain proportional sizes
and ore identities remain unchanged. Gameplay, source object IDs/positions and
saves are unchanged.
Nexus-specific ground, quarry rock, tilled beds, synthetic
building floors and underground terrain retain their existing treatments.

Private residential exclusion rock uses the purchased Top Down Mountain Edges
pack, exported by `tools/build_mountain_edges.py` into a 32px atlas with a muted
olive-grey ramp and transparent source exteriors. `MountainEdges` selects among 256
neighbour masks and four stable variants from the shared geographic ring. Full
edge/corner tiles retain their artwork; narrow and complex cells combine quarters.
Stair and deep-notch variants are excluded. The exporter matches the one-pixel
shared borders by their surrounding cells across all four variants, including
four-way vertices; source interiors retain their artwork. The adjacency test
enumerates every compatible horizontal and vertical neighbour pair. Selection does no runtime image
processing; collision remains the permanent residential bedrock rule. Trimmed
building-intersection cells use flat `ROCKY_GROUND` rubble from the transition
atlas, with the same olive-grey ramp. Solid edges prefer that rubble as their substrate
when adjacent, so the exposed apron belongs visually to the rock zone.
The mountain atlas contains only the purchased rock artwork; transparent pixels
show that live substrate. It never bakes an opaque soil square beneath narrow
strips, isolated cells or diagonal corners.

`TerrainTransitions` samples four adjacent materials from the renderer's geographic
ring, including tile-row seam resolution. Every surface material and selected
Nexus ground has a stackable transition family: one opaque local base and up to
three transparent native masks, with water last. The base and its masks start
half a cell southeast of the sampled cell's top-left, so the four sampled cell
centres coincide with the dual-grid vertices. This keeps one-cell islands and
strips centred on their logical cells. Exact-cell mountain overlays, tilled
beds and structural floors retain their own positions. The renderer's halo
covers the offset, and the terrain cache records the actual sprite bounds.
Tilled beds overlay the continuous native ground without removing its dual tile;
otherwise the neighbouring half-cells would lose their texture.
Map review deliberately displays each owning material without transitions.
Every surface ground display is one of these families, so every boundary has a
transition. Do not add a ground look as a per-cell colour wash, a square
fallback texture or an untransitioned overlay; add or reuse a family row
instead, and prefer reusing a similar family to adding one. Player-placed
stone fences enter the material ring as rock. Exceptions are decals (tilled
beds, burn soot, webs, grates), roads over the ground, and structural floors,
whose walls are their boundary.
Native 16px masks preserve outer/inner corners and disconnected diagonals. The atlas contains 26 families
(416 native frames), including public residential light slate, cold slate, original square commercial
concrete, scrub, Grove, selected Nexus grounds and four rocky-ground variants.
Grove ground uses the green Meadow grass interior in both native masks and
fallback tiles. Grove variants retain green ground beneath their authored props
and accents; the game and map review share these material choices.
`tools/build_ra_terrain_trial.py` records each interior and mask source in the
export manifest.
Grass meets other ground on rounded corners. Below the native rows the atlas
repeats every family (256 × 832 pixels) with masks re-cut on the logical cell
boundary: convex corners rounded and concave corners filleted at
`GroundMaterials.atlas.roundedRadius` (8 of 16 px, the most a dual-grid quadrant allows), each family's own opaque
centre and re-derived edge ink, and a mirrored one-pixel wobble so islands stay
centred. Water's row copies its authored bank rocks. `layersFor` offsets every
overlay frame into that block when the cell's four materials include a `grass`
family and a non-grass one, so the cost is one frame offset and boundaries
between non-grass materials keep their native shape.
`tools/round_terrain_corners.py` bakes the block as the exporter's last step;
run it alone to refresh the rounded rows of the committed atlas. Both rendering backends select these frames without a
permutation atlas, per-cell canvases or runtime pixel reads. Ground variants
use stable world-cell hashes, finalized before the modulo
(`TerrainTransitions.cellVariantHash`, `avalanche32` for biome textures): the raw
lattice hash's low bits are the cell parity and tiled two-variant families as a
checkerboard. Variants within one material share a boundary
mask, so concrete grout and rubble do not acquire internal soil cutouts.
Collision and logical terrain remain unchanged. `GroundMaterials` owns family
rows, selected crops, terrain mappings and variant groups for both export and
runtime. Surface atlas selection precedes fallback texture lookup. The retired
standalone rounded-corner atlas, per-cell corner geometry, duplicate Nexus texture bakes
and empty border layer are removed.
The colour-ramp blur and legacy shoreline strips are removed; structural
floors, source road paving and mountain edges keep their owners.

`tools/build_rogue_objects.py` exports native objects,
source assembly provenance and measured bounds; `WorldArtProfile` selects the
active Rogue object module without per-frame canvases or pixel reads. Water uses
the calm study palette. A faint, stationary double ripple marks the centre
of each fished-out cell, including sewer channels.
Retired tree/water and Dreamland profile notes are preserved in
`extra_assets/inactive/docs/art/legacy-map-art-profiles.md`. Their renderer
switches and historical source assets are outside the runtime load path.
Shared building geometry, active compatible props and required licences retain
their existing owners; a source pack is not an alternate runtime profile.

`TerrainTransitions.status(scene)` exposes readiness and current material coverage for
visual validation; `node test/ra-terrain-unit.cjs` checks selection and bake rules.

## World layers

Use these terms for object presentation and walking behavior, not pixel height:

| Category | Code value | Examples | Compass and walking behavior |
| --- | --- | --- | --- |
| Groundcover | `WorldLayers.GROUNDCOVER` | Terrain, nexus/variant textures, floors | Follows the map; no support lift |
| Ground decals | `WorldLayers.GROUND_DECAL` | X marks, tar puddles, holes | Above groundcover, below props; follows the map; no lift |
| Step-over props | `WorldLayers.STEP_OVER_PROP` | Cold/lit firepit, rocks, rubble, bushes, low walls | Upright; supports the player's feet while crossing |
| Standing props | `WorldLayers.STANDING_PROP` | Saplings, trees, lamps, dropped-item icons, houses | Upright; ordinary feet-based depth ordering; no support lift |

Treasure X marks use a reusable graphics overlay in `cobbleContainer`, alongside
treasure trails, above opaque terrain textures and below props. Clear and redraw
the overlay each frame so collected, covered and out-of-view marks disappear.

`WorldLayers.forObject` uses the explicit `RENDER_SPEC.layer` for decals and
`ObstacleStep.profile` with positive lift for step-over props; all other objects are standing props.
Do not infer a category from image size, shadows, or whether an object is lit.
Saplings and tree stumps are standing props despite their small size; stumps
counterrotate with the compass and use upright ground-contact seating. A felled
tree's stump is its own trunk: `treeStumpLook` picks a `tree_stumps.png` frame
(maple, pine or dead snag, recoloured from the pine sheet's stump) drawn at the
tree's `TREE_ART_SCALE` with its crown tint; street scenery stumps keep the decor
art. `ObstacleStep` measures
support continuously from world coordinates, so stopping on a prop keeps the
player raised; this is not a timed jump. Connected support masks stay in world
coordinates when the artwork counterrotates.

Furniture uses the ordinary object list so the Home's near walls can occlude
it. `FURNITURE` owns each item's frame, flat/mid/basin height and supported flip;
flat rugs are ground decals and mid pieces use `ObstacleStep.PROFILES.furniture`
for continuous support. Basins are walkable ground decals with no step lift;
they draw under the player, whose submersion crop hides only the lower body.
`RENDER_SPEC.furniture` seats each piece from its trimmed bounds at
`FURNITURE_SCALE` (0.7: pieces leave floor showing round them in their cell;
tall beds and bookcases still rise a little above it). Seating, emitters and planter crops all read that one scale.
Upright furniture uses the shared contact seating: medium hoppable pieces pin
one-third of their opaque sprite height above the bottom to the cell centre.
Art taller than one cell instead pins five source pixels above its opaque bottom. Flat rugs and
basins keep their ground seating and map rotation. Mirrored bounds keep the base
centred when flipped; the bottom three opaque rows locate its horizontal centre,
so an overhanging lamp shade does not displace its stand. Depth and lamp emitters
follow the same seating. Mutable furniture
appearances are not cached. The complete piece is fitted proportionally into a
16×16 icon for item surfaces. `tierSheetFrame` maps catalog tiers to the seven
styles: Crude, Simple, Fine, Veblen, Masterwork, Royal and Ancient. The shared
`furnitureFrame` resolver keeps world and inventory art together;
candelabras retain their roster art. Existing catalog tiers select the style;
these images do not introduce per-instance tiers or alter item progression.
Crops carrying a `planter` furniture id use
`RENDER_SPEC.furniture.planterCrop`: a 16px frame starting 3px below
the cell's top edge before applying the planter's seating offset, so its roots
move with the soil. Their normal growth art is unchanged. The crop
shares its planter's ground depth and sorts immediately above it, preserving
Home wall occlusion.

`python3 tools/build_furniture_sheets.py` rebuilds both sheets from
`assets/Objects/Furniture/manifest.json`. Approved overrides use a 24px native cell: small pieces are 16×16,
and beds/bookcases are 24×32. The builder scales these by 32/24 with nearest
neighbour sampling into the existing 32×64 slots. The manifest selects only
approved kind/tier pairs; all other art remains in the legacy 32×32 atlas.
`source/approved/approvals.json` records provenance, source/export hashes and
backdrop removal. Both roster and tier frames use the same approved source.
Icons fit the complete piece proportionally. Roster frames occupy 0–15 and the 91 tier frames
follow them. Frame 0 is retired; the candelabra source crop keeps its existing fit rules. The sprite audit covers every frame and permitted flip.
After rebuilding art, regenerate `ART_BOUNDS` and the DOM icon atlas so map,
inventory, shop and pickup-toast surfaces agree. Indoor lamps emit through the
shared lighting pass.

The 15-piece roster is Quilted Cot, Washing Tub (basin), Gear-Rim
Looking Glass, Oak Side Table, Four-Drawer Dresser, Clay Planter, Burgundy Rug,
Frontier Bookshelf, Floor Lamp (T3), Grandfather Clock (T3), Pedestal Owl
(T2), Riveted Copper Planter, Floor Candelabra (T1), Surveyor’s Globe and Brass
Stargazer. The floor lamp uses the stock Arcane Library shaded lamp in a 32×64 frame across
all quality tiers, with its light seated at frame y=14. The owl statues, clocks
and planters use generated 24×24 tier sprites. Both planter items share the seven
tier variants, with empty soil for crop overlays. The candelabra retains its
existing source crop; the tub uses its approved generated variants. Each piece
still occupies one floor cell.

Large item and gear portraits (48px and above) use the five 8×8 dialog atlases
in `assets/Icons/DialogItems`, built by `tools/build_dialog_item_art.py` from
sundries-reference painterly masters on black. `DialogItemArt` maps all 345
catalog IDs to 96px cells. Small inventory/map icons retain their original art.
Large portraits preserve variant tints and badges; loot rewards and tapped item
descriptions display them at 96px. The catalog records every reference crop and
generated cell; the manifest records source and export hashes.

Resolved appearances carry `layer`; pooled sprites carry `_worldLayer`. The same
category controls depth order, fading, and compass compensation. Ground decals
always precede props. Both prop categories interleave with actors by ground
anchor, with the player drawn above their current supporting props at every
compass heading. `_worldDecalCount` marks that prefix for the rotated depth sort.
The render camera anchor snaps once to the logical pixel grid before ground,
sprites and inverse taps project their positions. Physical player/GPS positions
remain continuous; player art projects against that same snapped anchor.

Contact shadows are presentation attached to props, not ground decals. A
prop's ellipse spans its trimmed art width unless its `RENDER_SPEC` row names
a narrower ground span (`shadowSpanSrcPx`, e.g. the bare snag's root mound);
then the ellipse ends at the art's bottom so the prop never floats over it. The
flat ground marks beside them (the elite's rune circle, the GPS ring) are
squashed top-down bakes: heading-up counter-rotates them like the shadows, and
the map's turn reaches their runes or ticks as a frame of their rotation strip
(`Render.groundMarkFrame`), never as a sprite rotation that would stand the
ellipse on its end.

Home’s cabin mesh and wall opening face the nearest eligible road. Where the
map has no road within doorway reach, the saved firepit marks the entrance.
The stone ring, smoke, lit fire and step-over footprint share its saved cell.

Continuous architectural walls are background geometry, separate from object
props. Their connected wall meshes remain attached to their ground footprints;
they cannot use per-object billboard rotation without opening gaps between
segments. In heading-up mode, `wall_perspective.js` retains ground vertices and
separate elevations for polygon, tiled and connected-prop walls. Each compass
change inverse-rotates only the height vector, selects camera-facing sides, and
orders short wall prisms by screen depth. Connected stronghold wall runs and
clipped hedge walls (the `connectedArtForTile` masks) join that batch through
`Render.drawConnectedWallPrisms` (source `props`): one union mesh for a core
and its connected arms, seated on the cells' terrain slots, rising by the
step-over lift (walls) or separate `heightPx` (walk-through hedges) in
`ObstacleStep.PROFILES`, with thickness from
`Render.CONNECTED_WALL_ART` and surfaces from `WallMaterials`. Those pieces leave the sprite pools for the frame;
they still interact from their data cells, and the batch runs on every floor
(`renderDepth`), so sewer vines turn with the ground. Walls support steps; hedges are walked
through without a hop, balancing slowdown or body crop. An isolated
wall cell keeps its rubble sprite; a lone clipped hedge cell joins the batch as
its core block, so it turns with the ground like the runs beside it.
`wall_materials.js` owns the shared cel-pixel atlas: connected hedges paint a
leaf-clump mottle (`paintLeafClumps`, 2px texels on a jittered lattice that
wraps at the slot edges) in a juniper ramp (the approved clipped-hedge greens
shifted toward blue-green), the side faces one step darker, across tops and bevels without a pale coping band. Tiling a
cropped strip carried its sawtooth divider into every repeat and read as stripes.
Creeping vines reuse the former procedural green leaf material, with a broad
24px footprint and a low 4px crown; cardinal masks join neighboring vine cells.
An all-vine Canvas pass stays in the low raised-prop layer and rasterizes its
textured triangles once. Planting, growth and tile rehydration advance the
scene's vine revision, so stable visible colonies render as one image until
geometry changes. Mixed wall and hedge passes retain per-cell world sorting.
Hedges have their own profile there
(`hedgeGeometry`): exposed convex corners round off in plan, a tucked-in foot
undercuts the clipped face, and a quarter-round shoulder rolls into a flat crown
at the step-over height, its rings dipping at hashed world points so runs read
bushy while joined edges stay square and seams share vertices. Stone walls keep single-width caps with shaded edges and transverse joints, mortared sides
and darker footing, and light crate wood. Only exposed edges bevel; shared cell
boundaries keep exactly matching cap vertices. Texture coordinates follow world
cells, so sub-cell movement and a view rebuild do not slide the material.
`wall_surface_renderer.js` submits the textured triangles through Phaser's
existing WebGL pipeline and uses affine texture triangles for Canvas fallback;
the Canvas adapter replaces the context transform with Phaser’s complete camera
matrix once, so flat and textured walls in a shared batch stay aligned. There is
no wall canvas bake or texture upload on heading changes. At a fixed
heading the command buffers are reused. House footprint foundations use the same
retained perimeter faces, descending below the floor instead of rising as a wall.
Only camera-facing sides draw; uncapped perimeters also support concave footprints
without triangulating their textured floors. Floors remain cached ground textures.
L1 sewer water repeats the approved sewer tileset swatch on actual water, water
beneath pier decking, and existing underground route centre lanes through
`FloorWallMaterials.groundTexture`. The runtime ground pool and floor viewer share
that selection and its prebuilt texture, replacing the ordinary animated water
texture in the same ground slot. Terrain and collision stay unchanged: actual
water remains water, piers retain their decking, and decorative channels remain
walkable cave-floor cells (which worldgen nevertheless reserves, so nothing is
seated in them; the profile's `channelWater` row names the floor). A tap on one
casts a line like a tap on water, and the shiny glints list channel spots on a
floor with a `fishPool`. Both actual water and L1 route channels use the normal
waist-up player crop; pier decking stays dry. Flight, dragon riding and raised prop
support clear the crop as on surface water. Dry L1 cells use one cool-grey 16px stone slab enlarged to a 32px cell, with stable world-cell
selection of 14/16 plain slabs, 1/16 cracked slabs and 1/16 grates. Planning
previews call the same selector. Other levels keep their existing ground.
Building interiors use 32px swatches from the PP Interiors Pack's `all floors.png`
(`assets/Objects/BuildingMaterials/all-floors.png`): square tiles for houses
and masonry for civic buildings. Forts and Home keep the procedural plank floor
(`biome11_0`); Home's is the same tile at `HomeArea.HOUSE.floorTexScale`
(`patternFor('home')`). The patterns
remain anchored to world coordinates and clipped to each footprint, except
Home's: its planks anchor to the cell lattice, shifted by
`HomeArea.HOUSE.floorTexOffsetPx` so a row of board joints lies on each cell
line, and its cells are ruled with a solid line (`HomeArea.HOUSE.floorGrid`)
rather than the ground's dashes, which broke into stray ticks against the seams.
`drawInteriorFloorTexture` repeats unshaded 32×16 source courses at half size
(16×8 at the 32px runtime cell), keeping floor motifs in proportion to furniture.
Nearest sampling preserves crisp edges. The wood and masonry swatches skip the
sheet's top wall-shadow band to avoid cell seams.
Procedural house roofs use triangulated caps and retained sloped roof faces.
`PolygonGeometry` owns collinear pruning, ear clipping and the shared even–odd
point-in-rings predicate. Renderers retain their own coordinate normalization,
canonical vertex order and mesh caches.
They share the same elevation projection in north-up and heading-up modes;
legacy sprite modes retain the north-up wall atlas artwork.
The WebGL low-poly path (`building_lowpoly.js`) is selected by renderer capability
in both north-up and heading-up modes; compass mode never removes wreck geometry.
It draws houses to match the 2D
billboard sprites: `BuildingLowPoly.LOOK` owns the height foreshortening, the
upper outer-edge ink pass, eave shadow, flat-deck bands and chimney numbers, and the
material sheets are cut once per material from the tilesets. Roof UV wrapping
uses the selected sheet's repeat: 360 texels for approved crops, 288 for generated
and cel sheets, so atlas boundaries preserve the material pattern. Each low-poly
building has a pooled render object in `worldContainer`, interleaved with props
and actors by the near footprint edge in the player's screen column (the
vertex-average anchor outside that column). This prevents the player in the
front half of a lot from drawing above its roof. Faces and ink groups
remain ordered within that building. One upward-shifted silhouette draws before
all building faces, including wrecks, so bottom edges and internal joins receive
no outline. This is whole-building painter ordering,
not per-pixel occlusion for long or concave footprints. Buildings retain map
rotation; only their elevation vector compensates for heading. The retained
geometry's pan offset also moves its sorting anchor, including at a fixed heading.
Ground floors and the legacy architectural walls remain in their background
passes. Standalone building viewers without a world container sort buildings
in their existing wall container.
Nothing fades over the player. A standing building hides the player only when
its visible projected faces fully cover the player's inset body box from in
front (`Render.buildingCoversPlayer`); footprint entry or partial overlap alone
never counts. The coverage test subtracts the union of
visible triangles for low-poly meshes and ramparts, retaining courtyard holes;
legacy sprite buildings require full containment by their trimmed art bounds.
These checks follow compass rotation and retained pan offsets. While anything
hides the player, `Render.syncPlayerGhost` draws a 40% copy of the body sprite
above every standing object (`playerGhostContainer`, just above the world
container); the occluders keep their opacity and ink. Each source keeps its
cover flag on its own live state (`scene._objectsCoverPlayer`, a wall group's
or `scene._lowpoly`'s `coversPlayer`), so a torn-down pass cannot leave a
stale ghost. The checks update without rebuilding geometry
or reading pixels. Home keeps its separate indoor roof-cutaway behavior.
All building wrecks share the house's broken masonry display, including locked forts
and quest castles. Castles retain their larger source footprint. `Houses.isBuildingWreck`
owns the display verdict; active Hives and Citadels remain enemy-controlled buildings.
House, fort and castle restoration retain separate gameplay routes.
`Render.buildingShines` marks Magic Hammer houses, sites with a
`Houses.wreckOffer` and completed Blessed sites. These visual marks apply only
to houses, never forts or castles, and never write Magic Hammer state or grant
its price/damage effects. Shining wrecks and restored shiny houses share one
cue: natural building colours (no gilded multiply tint or diagonal foil sweep),
the warm `LIGHTS.offerShiny` light pool, and rising golden pixel motes
(`Render.BUILDING_SHINE_MOTES`) drawn in `fxContainer` — never the floating
sparkle star.
The overlay's `claimEpoch` includes the shine ledgers so a change rebuilds.
Wrecks follow option B of the October 23 “Broken walls. Open ground” study.
Individual 3D blocks extend inward from the old wall line, with eight-unit
thickness, half-unit joints and one-unit clipped corners. Bays are clipped to
the complete source footprint at acute corners and concave returns. Five bays in each nine-bay run
rise through approximately 5, 10, 14, 11 and 5 units; long sides and the street
entrance retain broad openings. Seeded wear varies the heights slightly. Loose
fallen blocks are 2–4 units tall; their count scales with footprint area up to
24. Their full rotated bases must fit inside the source ring, including rubble
beside a breach. No roofs or raised framing remain.
`tools/build_wreck_plinth.py` uses the study’s FDR masonry crop, warm pale
speckled caps (tinted about 16% down by `LOOK.wreck.cap` so they never
glare above the lit walls), and a restrained ground scatter using the same warm stone
palette. Broad tarnish patches replace the study’s fine tiled grain and red
brick flecks. The generator also supports buried-rubble and worn-ground previews.
A five-unit brown border follows the inside of the footprint at 72% opacity;
clipped corners retain the same affine texture coordinates. A shared
64-unit alpha-mask strip supplies broken dashes with a building-seeded phase,
replacing individual dash polygons without a custom shader or per-building bake.
All profiles use the shared mask; their masonry palettes remain independent.
The border stays on the ground
beneath actors and masonry. Loose rubble uses the same clipped-corner
footprints as the wall blocks, without sharp highlight strips. Their side
vertices shade from 65% brightness at ground contact to unchanged brightness
at the top, adding no geometry and leaving the lids unchanged.
The subdued brown base has alpha 185/255 (73%, byte-rounded). Broad, softly
blended grime and worn patches reduce ground alpha to 86–144/255, exposing
more underlying terrain without adding fine grain. The background alone is
20% darker, with grime another 20% darker. Embedded stone scatter is 20%
lighter and more opaque; raised masonry keeps its original palette.
Sparse ground chips are composited separately, while raised
masonry stays opaque. The WebGL overlay must not paint an opaque floor beneath
this atlas. Ground follows the exact triangulated footprint and sorts below
the player. Rogue preparation preserves the approved colors and alpha without
an additional olive wash. No per-building material is generated.
Each raised section sorts independently at its baseline, so the player can walk
between near and far remains. Surface player movement already permits wrecks.
Damage is seeded by building identity and stays stable across reloads and camera
movement. The nearest street-facing doorway stays clear. Block end faces cut perpendicular to each wall; clipped corners separate
the individual stones. Each wall's thickness comes from the free depth inward from its own
bays (up to eight units), so a short jog or chamfer never thins the whole wreck; only a
narrow annex's walls use a thinner band. Geometry and material are shared and retained across camera
rotation; rebuilding does not bake textures or read pixels.
Canvas procedural wrecks keep their low broken perimeter walls through
`BuildingStyles.emit`; their cached floor must not suppress that geometry.
Legacy wreck sprites use the ground layer and
a flattened vertical scale; shape-only castles use that same artwork enlarged to
their source footprint. There is no separate ruined-fort sprite selection or ruined-castle
floor/rampart pass. Restoring a wreck returns it to standing architecture. The overlay's
cache includes `restoredCastles`, so paying the restoration cost immediately raises
the castle while its quest and claim remain pending.

[Low-poly building styles](../art/lowpoly-building-styles.md) owns the detail.
`WallPerspective` prisms (castle ramparts, Canvas fallback) read the same
table: height through `LOOK.heightScale`, and the ink outline is drawn once
per connected run (blocks sharing a ground vertex at any level, or one wall's
support) before that run's first fill, so a ring of sections and the merlons
standing on it carry one upper outer outline with no bottom edge or internal seams. Legacy castle and Home prisms retain their flat colors; connected walls and fort pickets use the shared wall atlas.

`scene.activeInterior()` shares Home's interior renderer and outside-darkness
mask with castles, detected malls and strip malls. Retail footprints come from the same
POI census as indoor-mall placement (`entry.retailInteriors`); two contained
public commercial booths qualify, including small strip centres. The player's
exact ground position opens the room, and stepping out restores its normal
building rendering. Retail uses the sheet's square tiles and Home keeps wood, with its texture
repeat scaled to 60% of the original size while its footprint stays unchanged.
The overlay replaces the host shell with Home's open-roof, per-wall geometry;
courtyards are excluded from both the floor and the lit interior. This changes
rendering only: shop rewards retain their existing interior/frontage positions.

Every restored surface castle opens an interior when the player's feet enter
its source footprint, before or after claim. A castle still in ruins
(`Houses.isCastleWreck`) never does: it keeps its rubble floor, which would
otherwise swap with the carpeted room every time GPS jitter crossed the
footprint edge. The keep, exterior towers and their flags
are absent indoors; low perimeter walls use the castle family's stone palette.
The floor keeps its paving beneath a clipped patterned carpet: burgundy/gold
diamonds for Citadel, terracotta bands for Bastion, and teal checks for Archive.
Carpets paint on the retained ground canvas with a world-stable phase and stone
margins, without new textures or world geometry. Leaving restores the exterior;
peeking never changes occupancy. Temple zones and standalone house turrets do
not become castle interiors.

Home uses the mapped building footprint when one exists. A repaired house
without a mapped outline and an open-ground cabin both use the saved one-cell
footprint for the walls, floor and indoor light mask. It draws no sprite: `Render.houseTextureKey` hands its role
a null key, and the overlay's Home branch (`building_overlay.js`) paints its
house floor on the canvas and then the house. On the low-poly path it is the
`home` role (`BuildingLowPoly.ROLES`); while the player stands inside
(`scene.homeInside`, part of the overlay's claim epoch) its recipe is
`interior` — the roof off, the walls level at the eaves, inner faces and a
thick timber top band (`interiorGeometry`) — and the lightmap masks the outside (see
Lighting). A skinned Home keeps its authored skin inside: the outer faces are
the facade seen from outside, cut at its `eaveHeight`, and the tops take the
skin's plain wall texel; only retail rooms and whole-shell landmarks fall back
to procedural walls. An interior is one render object PER WALL (`interiorGeometry`
tags each face with its ring `edge`; `BuildingLowPoly.add` places a mesh per
edge), each sorted in the shared world sort at its wall's sort point
(`WallPerspective.wallSortPoint`, the one rule both building paths share:
the baseline's point in the player's screen column at the current heading,
clamped to the wall's ends and re-asked every frame; a wall seen end-on
takes its end lowest on screen), so the player draws over the wall behind
them and under the wall in front along the wall's whole length at every
heading; a standing building stays one object at its near footprint edge in
the player's screen column.
Without the low-poly path (Canvas) the same house is
retained prisms in the `home` group (`WallPerspective`, `alwaysActive`) with
the palisade's thickness and a taller wall, a doorway gap on the door side
(`shape.door`), and a gabled two-tone roof with a ridge; inside, no roof and
the wall tops in the wall's own colour, and the group is `perWall`: every
wall section draws into a part of its own in the world container, anchored
at the same sort point and handed to the frame's world sort through
`WallPerspective.worldPieces` — never the one wall-container graphics,
which sits under the player's container and drew the player over every wall.
Inside, on either path, no wall is inked at all (`noInk`): a wall inking
its own outline over its neighbour's fill left black seams between the
walls, and the dark mask outside the room is edge enough. The interior's wall thickness is `BuildingLowPoly.LOOK.wallThickness`
(2.8 px) on the low-poly path, placed outside the footprint so the full floor
remains available. Inner and outer faces retain identical opening UVs, including
shutters, sills and the entrance. A shared interior atlas uses warm plaster and
wood trim from [Pixel Plains Interiors Pack by Jose Javier (SnowHex)](https://snowhex.itch.io/pp-interior-and-houses-pack)
(`all-walls.png`); its timber wraps over
the cut tops. Both sides receive directional lighting and darker ground contact,
including generated exterior materials. Thickness is `HomeArea.HOUSE.thicknessPx` (2 px) on the
prism path.
A door faces the nearest street: `BuildingLowPoly.streetDoor` picks the
wall (its `edge`), which becomes the facade's entrance bay (`geometry`'s
`entrance`) and carries the plank door panel. Home uses the same street-facing
wall for its entrance bay and its indoor wall opening. The sign seats over the drawn top, or
`HOUSE.signLiftPx` above the footprint's centre when there is no model.
That sign carries Home's luxury rank ("Home (Homely)", `_houseSignText`);
there is no separate luxury line. NPC house luxury appears in inspection.
Once a resident moves in, their delivery bubble becomes a 24px portrait board
on the front facade: dark green with a rounded brass rim and no speech tail.
It follows the same heading, zoom, modal suppression and toast overlap rules as
the existing delivery overlays. The portrait is the resident's conversation
identity, including Tilly's housed face.

A fort (tier 11; `Houses.displayRole` answers `fort`) is a palisade outer rim
plus a central gambling hall, never a generated body. The overlay paints the
fort's plank floor and emits the tier-11 pickets of `perspectiveEdges`:
separate pointed square posts with continuous cel shading,
sized and spaced by `WallMaterials.WOOD`,
along every footprint edge, as `WallPerspective` segments in the polygon group, so the rim
follows concave rings and turns with the compass like every other wall. Full
post bases are clipped to the source ring, including short edge intervals and
acute corners. Forts, wreck bays and legacy castle walls share the prepared
`PolygonGeometry.createFootprintClipper` and its indexed containment checks. The
hall is the approved `house_fort` sprite (`house_fort_unclaimed` before the
fort is unlocked), seated by the RENDER_SPEC `house` row on the footprint's
centre of mass at the fort row of `BUILDING_ART`; the overlay never records
the fort in `scene._proceduralBuildings`, which is what keeps that sprite
visible. `Render.BUILDING_STYLE_ROLES` has no `fort` row. On the low-poly path
the copper `city_storefront` hall replaces that sprite at the fixed width of
`BuildingLowPoly.FORT_HALL` (3 × 2 cells — 21 m × 14 m — else 2 cells
across at that aspect, each with its plank deck),
centred on the footprint's centre of mass in any orientation; a lot too small
for the 2-cell hall and its deck gives the hall its entire footprint (the
largest fit). With the overlay off, the tiled pass draws the
same rim from cell edges (`render.js`, tier 11). Turrets, wizard towers and
castles keep their own treatments.

## Coordinates, rendering and performance

The static map review resolves native terrain materials only for visible cells
at texture zooms. Its cached terrain border still samples adjacent tiles for
mountain edges; material sampling must not eagerly resolve offscreen road and
building backdrops. Leaflet is vendored so review startup works without a CDN.

Enemy roster sheets load when their kind enters the active creature bubble, before
viewport culling; a depth change or new spawn uses the same path. Sheets needed
for boot-baked inventory portraits remain eager. The loader deduplicates requests
and retains its single retry and palette hooks. During a cold transition the
actor uses a neutral warning marker until its own sheet arrives; the next
draw restores its directional/attack frame. Pet and elite recoloring waits for
the real source so a missing texture cannot become a permanent cached palette.
The treant’s revealed body uses its roster `artScale`; its hidden bramble keeps
the surrounding grove’s shrub scale.
A bigger body steps slower: a roster row’s `art.frameMs` is its walk beat at
the kind’s base size (heavy walkers are authored slow — the treant at twice
its sheet’s beat, the 32px brutes at 220 ms), and
`SpriteLayout.creatureStrideMs` stretches it by how much bigger the creature
is drawn than its base kind (a Giant variant’s 1.6×, an elite’s 1.15×, an
enraged rare’s growth); a smaller body never steps faster. Both frame
steppers (`creatureAppearance`, `legacyCreatureFrame`) read it; a sheet-drawn
hop (the slimes) keeps its own beat, paced by the sim’s step.

- `Render.drawSpiderWebs` draws cell-sized ground silk below characters and
  a strand from the fixed launch point to the moving projectile tip above
  the world. It reuses two graphics layers, culls to the viewport and clears
  both each frame, including depth changes; no cell-cache invalidation is needed.

- Shots fly between foot positions and draw lifted to chest height
  (`SHOT_DRAW_LIFT_PX`). Every player launch goes through
  `loosePlayerShot`, which starts the lift at the drawn body centre
  (`playerBodyDy`, so giant, mounted, dragon and flying bodies fire from their
  own chest) and eases it down over the aim distance, like a turret's
  `liftFromPx`. A streak is only as long as the distance it has travelled, so it
  grows out of the shooter's centre.

- Draw from the camera anchor using `coords.js` projection helpers. Reach,
  taps, fog and tile loading use `playerM` / `playerToWorldCell()`.
  Draw player-attached effects at `scene.playerScreen()`, not viewport centre.
- Named booth signs show the booth kind above at most two words of the rusticified
  place name. If the second word is an article or connector (such as “the” or
  “of”), only the first word appears. Full names remain available in dialogs.
- Road and path labels show the first word of the street's official name, then its
  street variant's name (`StreetVariants.labelName`, read off the dressed
  tile's `streetMarks`): "Athalmer Pottery". Generic suffixes such as Road and
  Lane are omitted. Plain streets show the word alone. Labels use 10px text;
  rotated bounds must leave a small gap, with overlapping anchors hidden.
  A label is inked from the surface under it (`RoadOverlay.labelInk`: the
  variant's `ROAD_THEME_COLORS` stone, plain or Nexus-suppressed paving, or
  `RoadSurfaces.MEAN_COLOR` for MD/LG) so it reads as engraved: a halo in the
  stone's own tone, glyphs cut darker (lighter on a dark surface), and a light
  lip one pixel below. `Render.roadLabelView` picks the text and ink once per anchor.
- The circular map and compass rim sit 55 CSS pixels above the layout baseline;
  the published aperture position follows the canvas so touch targets stay aligned.
- Zoom is camera-only. The resting view a game opens on spans seven cells
  (`DEFAULT_VIEW_CELLS`, `MAP_DEFAULT_ZOOM`); one level closer, five across
  (`PINCH_VIEW_CELLS`), is the room-sized view. Plain +/− buttons on the
  right change the resting span by two cells, bounded by `PINCH_VIEW_CELLS`
  and `VIEW_CELLS`; disabled buttons mark the limits. `_setRestZoom` is the
  resting zoom's one writer, and the view eases to a new rest through the
  peek's spring (`_tickMapZoom`: `ZOOM_STEP_MS` for a step, never a cut).
  Stepping inside Home (`homeInside`) eases to the closest level on its own
  and stepping out eases back to the player's choice (`_tickHomeZoom`,
  `HOME_ZOOM_MS`; once per crossing, so a step taken inside holds until they
  leave; never underground). The choice lasts for the
  session, including modals and depth changes. A pinch sets the resting zoom
  too: on release its zoom stays (`_pinchEnd` → `_setRestZoom`), anywhere
  between the full view and `PINCH_VIEW_CELLS`, and a later +/− steps from it.
  `_applyMapZoom` clips the camera viewport and counter-scales map chrome;
  the DOM controls never zoom or rotate. Gameplay ranges and loading stay
  based on `VIEW_CELLS`; taps convert back through `_unzoomPt`.
  The opening shot uses the same camera: after two seconds with the map
  unobscured it eases from a close view of the player to the selected resting zoom.
- Once Phaser selects its renderer, software Canvas uses a 1× backing store:
  the logical pixel-art grid. WebGL retains its 2× memory budget. This avoids
  CPU-bound high-DPR rasterization during map rotation without changing CSS
  layout, camera projection or pointer coordinates. Both cameras use the same
  existing resize path, which explicitly restores the logical CSS size before
  refreshing input bounds when returning to scale 1. Explicit `?rscale=N` remains a diagnostic override,
  bounded to 1–2×; game cadence is unchanged.
- iPhone compass samples with a negative or non-finite heading are ignored,
  retaining the last usable bearing. `webkitCompassAccuracy` never gates a
  valid heading: iOS reports -1 for long stretches indoors or while it wants
  calibration, and rejecting those froze the map.
  The first absolute bearing replaces any relative startup smoothing history.
- Heading-up is the default (`?headingUp=false` keeps north up). The main
  camera turns about the view centre by `-compassDeg` (Q / E manually rotate on
  desktop), and the map clips to the inscribed circle. Phaser's two-corner
  camera cull is disabled for that camera because rotated bounds invert;
  world pools and masks still bound rendering. Camera scroll remains fractional
  (`roundPixels=false`) so Phaser cannot shift the solved rotation centre away
  from UI projections and inverse taps. Depth ≥ 90 draws on an
  unturned `uiCam`. Upright art counterrotates around explicit ground anchors
  and sorts by rotated feet only between `prerender` and `postrender`.
  Groundcover and ground decals retain the map rotation. Body effects (the
  ghost's halo layer included), tree fruit and tower
  flags share their owner's anchor; transparent frame padding is not a foot.
  Roof signs and DOM delivery bubbles use that same footprint anchor; batched
  sign boards and smoke counterrotate their drawing commands. Contact shadows
  keep their ellipse orientation. Building shadows share the building pivot,
  retain their screen-vertical inset, and size to the visible art footprint.
  Broken lamp posts and the flint nodule stay upright. Dropped inventory icons,
  shells and driftwood lie flat and retain the ground rotation.
  Creature appearance directions rotate without changing simulation state.
  The player facing chevron is omitted in heading-up mode when a device
  compass reports, unless direction lock is engaged. The gold lock beside zoom
  holds the current map rotation while sensor readings continue; the caret then
  shows phone direction. Unlocking eases toward the current sensor heading.
  Confusion's fixed-rate heading bypasses sensor easing and its dead zone, so
  the map turns steadily; without a sensor, expiry restores the prior map angle. This
  scene-local choice resets on scene creation. Until a GPS fix is captured,
  direction is forced locked even if the heading sensor reports; an enabled
  debug GPS stick counts as a fix source from the start. Tapping the
  lock subscribes to the shared GPS watch and unlocks on success; failure keeps
  it locked. Repeated taps share one pending request, released on shutdown.
  Q/E sets a retained view-heading target in 15-degree steps, including without
  GPS or while locked, without changing facing or sensor readings. Typing and
  modified shortcuts are ignored. Using the lock clears that manual target.
  Detection alone does not relocate a sandbox or teleport world. Desktop without a heading sensor
  and north-up mode retain the caret. The caret is foreshortened down the
  turned screen (like the GPS ring), not the map's y, so it lies flat at any
  map turn. It is ground paint under the body,
  so it is pushed out along the heading by the least that takes it off the
  body's on-screen box; pointing up-screen it clears the head instead of hiding
  behind it. The heading-up compass rim keeps its north marker.
  Game state stays north-up; taps, peek drags and steering convert back
  through `HeadingUp.toWorldVec`, including the manual GPS stick.
- Map annotations use `HeadingUp.toOverlayPt` for UI-camera graphics: rotate
  and zoom their ground anchor, then apply the upright body/head lift. Work
  rings, tools, watering effects and enemy health bars mark themselves `_huUI`
  after projecting, avoiding a second transform. Toasts keep `_huAnchor`
  separate from stacking, head lift and drift; default loot and banners stay
  fixed in the UI, including their DOM icons. Rim dots intersect the visible
  circle at the current zoom; labels stay upright inside it and taps retain
  the corresponding unzoomed world point.
  Both cameras refresh their render scale on resize. Multiplayer names,
  health bars and ping graphics use a counter-rotated annotation container
  with the same projected anchors and circular rim limits.
- The player's feet sit on the GPS fix. Ground marks (shadow, footprints,
  the facing chevron, the GPS ring) use that point; body
  effects use `playerBodyDy()` so they also follow the downed pose. Do not
  compensate for sprite seating by changing the projection. Step-over support
  re-seats the shadow at the current ground point after movement, alongside
  the raised body; its shadow never inherits the support lift.
- Long grass keeps the player grounded and crops the lower half of the current
  frame, leaving the head consistently visible through gaps between blades.
  `ObstacleStep.grassCovered` follows the whole grass cell; harvesting or leaving
  clears the crop. Flight, dragon form, collapse and raised support override it.
  Sparse roadside clumps, reeds and clipped hedges retain natural occlusion.
  Grass adds no sinking, step lift or balancing slowdown; `covered` remains
  the general foliage footprint, separate from liquid submersion.
- Water, tar-yard terrain and unburned street tar puddles lower the player's
  body to the waterline and crop away the lower half of its current sprite frame.
  Furniture with height `basin` does the same at the player's feet cell on the
  current depth, indoors or outdoors; picking it up restores the pose next update.
  The Wash ability still requires an owned indoor Home cell.
  This spatial pose stays while paused, clears on dry ground, and yields to
  flight, the dragon form, collapse and step-over support. It does not change
  movement, reach or feet-based sorting; heading-up rotates the same cropped body.
- Quicksand reuses the water crop and `playerBodyDy()`, progressively lowering
  the body until only the top four source rows remain (the hat tip). Its foreground hazard state
  owns the progress; the pose never changes world feet, reach or heading.
  Leaving marked sand, changing floor, flight, support or collapse clears it.
- Flight raises the body by the consumable row’s `liftPx` through `playerBodyDy()`;
  the shadow, world position and ground sorting remain at the feet. Expiry lowers
  the body automatically. Thrown flight potions also raise creature bodies.
- Upright scenery and characters (including the player) share
  `Render.sortWorldDepth`: lower continuous ground/feet Y renders in front.
  Use stable seating geometry, never animation lift or whole cell rows.
  Add sprite appearances to `RENDER_SPEC`; ground surfaces stay underneath.
- Layer order is landcover, variant surfaces, building footprints, walls,
  ground state (such as oil spills), then objects and characters.
  Building footprints and walls are background. House foundations draw a shaded
  base below the top surface with a thin rim. Temples use retained foundation
  faces below the rune floor and low, capped stone perimeter walls above it;
  `TempleArt.geometry` owns their dimensions. The prisms retain concave
  footprints and screen-up height through compass turns, without moving runes.
  House sidewalls stay close to
  the footprint's brick colour, with a modest shadow in both restoration states.
  Polygon fort walls and tiled castle
  ramparts live in `buildingWallContainer`, immediately above the footprint
  layer and below pads, traps, shadows and every interactable. Step-over wall
  and hedge pieces instead join the shared world depth sort, one part per cell
  piece seated at its cell (`WallPerspective` per-wall parts, as grass, loose
  props and castle walls), so a hedge or wall hides the props and the player
  behind it and draws under those in front; ground shadows are ground decals
  and still sort below them. Both layers share the world viewport mask. Wall geometry
  never adjusts an actor's feet. Generated castle walls, towers and keeps instead
  join the world depth sort at their shared ground supports, so props behind
  them cannot paint over their raised faces. Legacy tower sprites and
  flags retain ordinary world ordering. Legacy tower textures fade fully to transparent
  across their bottom ten pixels so cell-seated bases blend into angled walls;
  this is baked once for both restoration states. Walls and footprints use a muted
  palette so interactables remain distinct. Unclaimed house and fort floors
  retain a little more brick red and weathered timber warmth beneath the green
  wash; their existing slime, grain, cracks and dark foundation edges preserve
  the dilapidated state. Restored floors and castle materials keep their palettes.
  Legacy fallback castle courtyards are cell-tiled using two native Dungeon Gathering slab
  recipes: a horizontal half-cell slab with two small squares, and a vertical
  half-cell slab with two small squares. Polygon courtyards scatter these across
  a cached eight-cell-square repeat; tiled floors select by world-cell hash.
  Native recessed joints remain intact and polygon courts add no second grid.
  Legacy fallback wall caps and faces use `CastleStyles.rampart` dimensions in both
  renderers. The cap stays narrow while the shaded face stands well over
  twice its depth, so walls read as three-quarter uprights rather than a
  top-down outline; polygon corners use bounded bevel joins with faces beneath them.
  The polygon wall group stays active in north-up mode too, including isolated
  castles and forts with no neighboring temple or restored house.
  Merlons have low rectangular tops spanning the full wall-cap width, with both
  opposing faces flush with the wall below at every angle. Their length along
  the wall is independent of its thickness. Full end blocks reach each corner;
  the rear highlight stays inside the cap silhouette. Polygon wall bodies and
  crenellations use separate cached passes, with every body drawn before the
  crowns so adjacent wall sections cannot cover a crenellation top. Heading-up
  prisms order each supporting wall by screen depth, then draw its bodies before
  its crowns, so a rear crown cannot overpaint a nearer wall. This retained
  centroid ordering handles ordinary joined walls; intersecting walls are not
  split into an exact visibility graph. Castle wall
  bodies omit mid-wall shadow stripes; the bottom silhouette and a quiet rear highlight define the edge.
- Only buildings and trees of medium canopy or larger (`fadesOverPlayer`,
  over `treeSizeClass`) can hide the player and show its ghost; small trees,
  rocks, lamps and every other prop never count. Inside castle grounds, that
  castle's other pieces count too. A prop hides the player only when its art
  overlaps the player's inset body box and its world depth draws it in front
  (`Render.objectCoversPlayer`). The
  overlap uses cached trimmed `ART_BOUNDS`, or a `RENDER_SPEC` row's
  `artBounds` for procedural art that declares one (the street lamp's
  ironwork, `RoadOverlay.LAMP_BODY_FRAC`), else the frame bounds, and updates even on reused sprite slots.
  Tool access never changes prop opacity. Buildings instead require full
  body-box coverage, as described in the low-poly section above. On a turned heading-up map
  both boxes stand at their turned feet and lower turned feet count as in
  front (`Render.headingFadeView`), matching the heading-up draw order.
  Prop contact shadows turn about their prop's ground anchor, so a tucked-up
  shadow stays under the art at every compass heading; a wild plant's authored
  shadow (`Render.wildplantShadow`) is the same ellipse rule off its seated
  art at the plant alpha, centred on the foot `Render.plantPlacement` draws
  the plant on, and turns about the plant's cell point; the shrine pedestal
  (`pad_shrine`, drawn with its masonry face south) turns back about its cell
  centre the same way, while flat POI pads turn with the ground. Ground decals retain their own
  opacity, and fruit overlays follow their tree.
- Ordinary props resolve taps by data cell (`sameAbsCell`). Buildings additionally
  accept their visible roof and wall extent through `Render.buildingHit`: retained
  visible triangles for low-poly meshes and wall prisms, trimmed art bounds for
  legacy sprites. Hit tests use the same heading projection and pan offsets as
  drawing; pointer input has already undone camera zoom and heading. Overlapping
  buildings select the frontmost drawn owner, with no hits in empty corners of
  pitched roofs. The owner routes through the ordinary interaction registry and
  existing reach/visibility gates; ground-footprint taps remain supported.
  A tall prop's crown (a tree, a fingerpost, a lamp) is drawn over the cell
  screen-north of its feet. When the tapped cell holds no object of its own,
  the 'object' handler passes the tap to the prop whose trimmed drawn art
  contains the point (`Render.tallPropHit`): the frontmost visible pooled
  sprite whose owner stands in a neighbouring cell, never its own cell and
  never further, with a drawn piece (a fingerpost board, `_owner`) answering
  for its prop. An occupied cell keeps its occupant, so a crown never steals
  a tap from what stands under it. Wild plants stay cell-only.
  Creature taps test the drawn body box from the foot along screen-up
  (`HeadingUp.toScreenVec`), since bodies stay upright on a turned map; being
  off the cell grid, that padded box is grown 10% about the drawn centre.
  Seat upright cell props through `SpriteLayout.contactSeat` and `ART_BOUNDS`:
  pin the opaque art's ground contact at the cell centre. Standing props use a
  contact five source pixels above the opaque bottom (clamped for smaller art);
  hoppable props no taller than one rendered cell use one-third of their opaque
  height above the bottom, selected by the same `ObstacleStep` profile as walking.
  Taller silhouettes use the five-source-pixel rule even when gameplay allows
  stepping over them. The horizontal contact uses the
  measured base centre when available. `Render.resolveObjectAppearance` and
  `Render.plantPlacement` share this rubric, including scaled and mirrored art.
  Flat items keep their ground-aligned seating through `seatInCell` and receive
  no compass counterrotation. Shadows and labels share the upright contact pivot;
  visible bottoms remain screen-relative for depth. Buildings, moving creatures
  and canvas-baked street lamps retain their authored ground-contact geometry.
  A house sprite (small and medium tiers) stands its bottom-middle on its
  footprint's centre of mass: the object sits on the nearest footprint cell
  and carries the remainder (`footDx`/`footDy`, worldgen
  `footprintFootOffset`); its shadow, sign, roof plate and bubble follow the art.
  Building contact shadows use 25% opacity.
  Use a stable `seatFrame` for animation. After art changes, run
  `node tools/sprite_audit.js --emit-bounds` and update `src/sprite_layout.js`.
- Underground rock walls use full-cell 32×32 prisms, 19px high, through the
  retained `WallPerspective` renderer in both north-up and compass views.
  `FloorWallMaterials` supplies the approved per-level caps, native 16px face
  textures and 3px exposed lips; runtime and floor viewer share its atlas.
  The compact source strip and provenance live in `assets/Objects/Cave/`.
  Ground materials for all seven depths use the same source manifest and strip.
  `groundTexture(entry, index, type)` selects only existing floor cells: L1 slate
  with sparse grates and broken paving, L2 brown cave earth, L3 rough earth,
  L4 pale stone with interleaved native slabs on authored dwarven-city cells,
  L5 muted violet stone, L6 charcoal paving and L7 rose temple slabs. Existing
  lane masks select route materials; stable absolute-cell hashes select sparse
  alternate wear. Water/lava retain their terrain identities and wall cells
  never receive floor textures. The builder rejects transparent material crops
  and records exact source positions, baked tints and slab assembly provenance.
  Atlases are baked once at startup. Live neighbour masks rebuild geometry after
  mining or tile arrival; compass and fractional camera movement reuse it.
  Internal faces are omitted, and individual blocks share the actor depth sort.
  L1 recesses the upright face 5px, with the crown pulled back to meet it and five
  quarter-circle strips returning to the floor boundary. The entire profile
  stays inside its cell; the crown follows the recessed face without an overhang. Exposed outer corners
  use inward miters; closed diagonals pin inside-corner endpoints, tapering the
  recess over 5px so L/T junctions close without holes. Straight cell seams
  retain identical profiles. Continuous UVs span the subdivisions; camera-facing
  selection uses the existing retained renderer, including compass rotation.
  Depth-specific parts hide on floor changes. L6 keeps near-black caps and a
  stable one-in-four cracked-wall variant keyed by absolute cell. Floor profiles
  own wall placement: the material renderer never creates walls on open L5 or
  raises L6 lava pits into rock masses.
- Connected ground art that must abut its neighbours (chasm sections) seats on
  its terrain slot through `absCellScreenCentre` (coords.js), never on its own
  rounded `deltaMToScreen` point: neighbours' float centres sit `CELL_PX` ± epsilon
  apart, and rounding each alone opens an intermittent 1px seam.
- List actual crop `frames`, not sheet-cell counts. Hash the full id for
  per-cell variation (`wildplantFrame`); do not use id length or transient indices.
  Legacy `PLAIN_ROCK_VARIANTS` (pair and single, reached through the four saved
  `PLAIN_ROCK_SLOTS`) retains rock yields independently of the neutral material
  silhouettes; loot messages report the actual quantity rolled. A larger
  variant must be distinct art, never an existing frame at a bigger scale.
- Map Apple and Worldpeach trees use recoloured RA rounded canopies from
  `tools/build_rogue_fruit_trees.py`: apple foliage is cool green with cream
  blossoms; Worldpeach foliage is warm olive with pink blossoms. Bark, roots
  and alpha retain the source pixels. The active profile registers crown bounds
  for the existing separate fruit overlay; compact sapling inventory icons keep
  their original sheets. Planted map trees grow by scale.
  Both species keep their mature size after picking. Their
  24-hour fruit regrowth is green for the first 12 hours, then uses the mature
  blossom artwork for the final 12 hours.
  Ripe trees return to the green frame
  with separate fruit overlays. `Crops.fruitTreeState` owns readiness and the
  blossom window; initial sapling growth still flowers during stage 3.
- Procedural wildplant backgrounds carry the shared layout's `_terrainScale`
  into the normal crop renderer as a size multiplier; cell positions, crop art
  and harvest rewards remain owned by their existing records and tables.
- Large gas-emitting mushrooms reuse the regular giant mushroom frame, scale
  and seating with a yellow-green tint shared by gameplay and map review. Small
  gas mushrooms retain their dedicated art. The renderer carries `gasEmitter` into the crop view without changing crop
  identity, harvest rewards or inventory icons.
- A creature's contact shadow centres 3 px above its ground point
  (`SHADOW_LOOK.creature.dy`), so its feet stand on the ellipse's middle; the
  elite's rune circle shares that centre.
- NPC sheet corrections live in `SpriteLayout.NPC_SHEETS.render` and bake once
  through `makeNpcSheet` at asset load. Grove fox bodies take the citizens'
  outline ink but stay at their native 16px: a non-integer resize (16 to 20px)
  doubles uneven pixel rows and reads as glitchy. Map animations, dialogue
  portraits and the NPC roster use that same transform.
- An elite (`Combat.isElite`) keeps its own colours, baked vivid once per
  sheet (`Render.vividTexture`), under every renderer. Shiny animals also
  retain their original or individual pet palette. Shiny objects use a moderate
  outer gold rim with zero inner fill and a moving glint; the body is
  never tinted gold for rarity. Suspend the outer glow on translucent object
  art: Phaser interprets translucent interior pixels as outside edges and
  otherwise fills the body gold. Keep the same glow controller; retain the glint. Canvas and FX-disabled WebGL retain the
  sparkle marker and shared light source. Its twin rune circle is two white rotation strips
  (`elite_ring`, `elite_ring_inner`, baked at boot) turning against each
  other and tinted the rank's `ring` colour — `Render.canvasTint` bakes the
  tinted copy under Canvas, which ignores sprite tint. A sprite rotated after
  being squashed tilts the ellipse, so a turning ground mark is a strip, and
  the compass turn is a strip frame too (`Render.groundMarkFrame`).
- Flat ground marks share one table, `GROUND_MARK` (render.js): the bake size,
  the on-screen width at which the baked strokes land at their designed
  weight, the tilt that lays a top-down bake flat for the south camera, the
  strip step, and the stroke passes (dark under-stroke, soft halo, line) in a
  mark's ink.
  `bakeGroundMark` (scene_create.js) is the one bake; the elite's rune bands
  and the player's GPS ring (`gps_ring`, baked in gold) are its rows. The GPS
  ring's `GPS_RING` row carries its own on-screen width and tilt (at the
  shared tilt it read squashed) and the facing caret's paint instead of the
  halo: a gold line on a dark outline with no drop shadow (`GPS_RING.passes`). The caret is pushed off the ring as well as the body. The GPS marker (`gpsGhost`) is drawn while there is a fix:
  the yellow ring, which fades out as it nears the body until at the feet
  nothing is drawn (`GPS_RING.fade`, `Render.gpsMarkerStyle`) — never a disc
  or second contact shadow that follows the fix. Radius decreases linearly from full at one cell to half at five cells,
  clamped there beyond five; distance is measured in world metres independently
  of zoom and heading. Once its centre is off the visible map, its
  bearing is a micro gold rim dot (`_drawGpsRimDot`, drawn with the MARKERS
  on the rim layer). The walk-home lead stops on the ring's ellipse.
  The shine sweep and a warping rank's space warp (`Render.setEliteWarp`, a
  camera post pass attached only while one is on screen) need the device's
  graphics-FX opt-in (`Render.canShine`). Phaser's PreFX pipeline draws its
  offscreen passes under the current camera scissor, and the map camera is a
  sub-viewport, so `Render.guardPreFxScissor` lifts the scissor around each
  FX quad (app.js installs it before the game boots); without it a shiny
  prop vanishes or shows a slice at every zoom but 1 and every heading.
- Timed tool work keeps one ordinary map-note label above the player's head
  (`chopping...`, `mining...`, `tilling...`, `fishing...`, `catching...`, or
  `hunting...`). It follows the player through heading changes and persists for
  the job, clearing on completion, cancellation, death or scene shutdown.
- Centre a static target's work wheel in its cell; a creature's (a net
  capture, a hunt) rides the creature, on its body (`creatureWheelDy`). Use a
  small, solid disc at 50% opacity. Seat enemy health bars from `CREATURE_ART`
  helpers, not fixed pixel offsets. Work tools animate at the wheel.
- Bake repeated cell geometry into textures (e.g. tilled beds). Reset mutable
  properties such as watered tint whenever pooled sprites are reused.
  Cave wall, chasm and seven depth-wall atlases are exported by
  `node tools/build_cave_textures.cjs` and preloaded under their existing
  runtime keys. Run the exporter with `--check` after changing the painters
  or their source art: it checks decoded pixel parity and the mixed
  image/canvas tool fallback. The runtime painters remain fallbacks; ordinary
  surface startup must not regenerate these underground atlases.
  Surface startup reads the selected terrain strip once for ground colours;
  road palettes share each base layout's pixels and luminance statistics.
  `node test/terrain-startup.cjs` checks the readback budget, ground colours
  and road palette pixel parity against the uncached path. Terrain sprites,
  pier planks and street-label Text canvases allocate only when drawn; their
  pools retain slots and hide unused tails after each cell rebuild.
  Authored building preparation shares each native mesh across roof palettes
  and recolors each distinct RGB only once per palette. Emblem atlases keep
  their original pixel art in a compact 128×32 texture with matching UVs.
  Normal scene startup passes `{review:false, defer:true}`: it skips flat-shop
  review variants and only registers the models. Each model bakes on its first
  ask (`modelFor`, about 40 ms in desktop Chrome), which is the one pixel read a
  rebuild may make, once per material and palette per session. The game never
  warms every registered model: that held roughly 140 MB of materials and roof
  copies the map mostly never showed, and an iPhone 12 tab was killed (Safari
  reloaded it) when a restore pushed it over its memory limit.
  `AuthoredBuildings.warm` remains for tools. Review tools call the default
  `prepare`, which bakes everything before returning and can add the review
  variants later.
- Phaser canvas textures keep no JS-heap copy of their pixels
  (`src/phaser_canvas_texture.js`, loaded straight after Phaser). Phaser 3.87
  reads a canvas texture back on creation and on `update`/`draw`/`clear`, and
  kept that ImageData only for `getPixel`. That copy roughly equalled all
  canvas-texture memory. The patch drops it, makes `update` a plain upload, and
  has `getPixel` read its one pixel. Keep game code off a texture's
  `data`/`pixels`/`imageData`: read the canvas context instead.
  Measured at phone size (390×844, DPR 3) on the live map: heap 304→140 MB,
  canvases 112→41 MB, GPU textures 178→109 MB.
  `test/authored-startup.cjs` checks geometry and pixels against an optional
  `BASELINE_DIR` containing the previous authored-building/palette sources.
- Respect `FPS_LIMIT` and its elapsed-time cadence adapter. The default stays
  30 fps for battery life; `?fps=0` follows the display, including 120 Hz.
  A lower rate goes through the adapter's `loop.setStepFps`, which can slow
  the capped loop but never raise it: a story dialog (`_storyPause`) steps at
  `STORY_PAUSE_FPS` because the held, dimmed map has nothing to show faster.
  Power outside the loop follows the same idea of doing nothing for nobody:
  `WakeIdle` (`scene_geo.js`) holds the screen wake lock only while the
  player touches the screen or the body travels, so an abandoned phone
  reaches its own screen timeout and the hidden page pauses the loop and
  GPS; a standing player's presence frame is a 15 s heartbeat, and facing
  alone is resent only past `FACING_SEND_DOT` (`multiplayer.js`).
  Wall-clock housekeeping must not count game steps. Feed Phaser's measured
  display interval to the adaptive tile-slice budget so a long slice cannot
  hide an 8.3 ms refresh as a 16.7 ms frame. Per-frame tile scans use
  `WorldGen.forEachItemInBox`, not flat object arrays. Widen queries for
  offers/lights beyond the sprite cull. Indexed objects do not move in place.
  Pirate ticks retain per-tile membership but read live positions and truce
  state; moving creatures never use the static spatial index. Grove plates
  use a derived plate-only index with the same chunk bounds and ordering as
  the object query, and read pressed state on every visit.
  The load profile's frame histogram covers foreground time from page load,
  including startup. Boot summary durations stop at the first playable mark.
  Later GPS relocations and scene restarts remain in the full timeline, and
  background ring totals cover the entire recording. Its POWER section reports what frame times cannot: held
  foreground time per `__boot.state` name (wake lock, GPS watch, story
  cadence), relay frames per `__boot.bump`, and the charge lost where the
  Battery Status API exists (Chrome on Android). Hidden time is excluded and
  the battery baseline restarts on resume or a charger change; a drain rate
  needs ten unplugged minutes. Visibility and page-cache suspensions reset its baseline;
  visible stalls remain recorded. An unattributed gap means no named span was
  open, not proof of renderer work. Still-frame timing compares body position,
  camera peek and heading after the update; it does not imply animations stop.
- Ground coins pulled by the Ring of Gathering move every scene frame using
  elapsed time, capped at 100 ms after a stall. Their speed is independent of
  display cadence; collection still resolves at the player's feet.
- Cached drawing keys must include every input. `Lighting.frameKey` uses the
  quantised light clock; new tile arrays read per frame need a derived index.
  Retained walls reuse their projected geometry at a fixed heading while
  player-relative fading and sort anchors remain live. Canvas triangles retain
  their paths and UV transforms until geometry or atlas dimensions change;
  off-camera rejection uses transformed bounds with an antialiasing fringe.
  Building coverage rejects nonoverlapping bounds before allocating projected
  triangles, then uses the exact triangle-union test so courtyards stay opaque.
  `drawObjects` caches appearance by identity only for generation-immutable
  records, reuses their configured pool slots while body and camera stand still,
  and sorts the shared world container only when membership or assigned depth
  changes. Canvas also rasterizes unchanged wildplant sprites by absolute ground
  row while standing north-up; heading-up rotation, movement, work, shine,
  weather tint and cover animation keep their ordinary live sprites. Grass
  retains one world-sorted part per blade root, so an actor inside a cell
  stays behind its foreground blades. Whole-cell raster caches cannot preserve
  that within-cell occlusion.
  Plant data remains in the draw list, so taps and contact never depend on the
  cache. Work transitions invalidate reuse,
  while connected, clock-driven and saved-state art stays live.
  Appearance passes carry their own scene, house roles, fruit clock and fruit
  list. Spec callbacks receive that context explicitly; cached resolution uses
  the same pass as its scene owner, so interleaved previews stay independent.
  Tilled overlays only read farm state; tile loading and crop removal reconcile
  invalid empty soil through `Crops.reconcileTilled`.
- A cell-crossing rebuild never reads pixels back: no `getImageData`, no
  per-piece `textures.createCanvas` (Phaser reads the canvas back on
  creation). Bake short-lived canvas pieces into shared atlas pages
  (`building_overlay.js` wall atlas) and apply a colour treatment to the
  colours (`unclaimedMaterialColor`), not to finished pixels. When retained
  building paint still covers the padded view, `BuildingOverlay` plans the
  next geometry on one update and paints that saved plan on the next. First
  paint and teleports remain synchronous because no retained picture can cover
  them. A changed frame key or movement beyond the retained pad cancels an
  unpainted plan, so claims, tile replacements and same-tile teleports cannot
  land stale geometry. Polygon, castle and Home wall groups finalize together
  through one `WallPerspective.finish` update, so each rebuilt group projects
  and paints only once. The road overlay
  retains its visible base/restored pair while it paints a hidden pair in 2 ms
  slices, then swaps both atomically; each pass reuses its full-size scratch
  layers between rebuilds. Measured: one read-back per building per crossing
  was the walking stutter on iPhone.
  Low-poly building meshes are kept from one rebuild to the next:
  `BuildingLowPoly.add` signs each placement (lot shape, recipe, roof variant,
  doorway wall and the door-reach streets, all relative to the lot) and
  `begin` hands the previous build's placements back, so a building still in
  the window is re-seated at its new frame position instead of re-cloning
  its faces, and `update` slides its existing projection when the heading has
  not turned. Anything in the signature that changes places it afresh; a
  build that omits a building drops it. The mesh render pass runs for every
  building every frame, so it allocates nothing per face (vertex tints are
  kept on the face until its light or alpha changes) and submits nothing for
  a mesh whose projected box (`_cull`, kept by `update`) lies outside the
  camera viewport; the window holds several times the buildings the turned
  map shows. Measured on recorded tiles: the mesh pass was three quarters of
  Phaser's render time before the cull.
  Castle material meshes retain local triangles, UVs and decorations across
  camera translations. Each draw gets fresh projection state and is culled
  against the current view. Cache keys include footprint, family, restoration
  and keep choice; retained geometry is bounded by entry and face counts and
  released at scene shutdown. Very large sites keep the original viewport-
  culled construction so a first paint does not build an unseen perimeter.

- The authored building depth pass hands GL state back through Phaser's
  pipeline rebind, scissor and stencil bookkeeping. Never query GPU state
  per building: `getParameter` synchronizes the driver even without a pixel
  read. Wreck mesh keys round local footprint and road coordinates to four
  decimals, matching the ordinary mesh cache, so camera-origin subtraction
  cannot retriangulate unchanged geometry while walking. Local eave/atlas splits
  and per-wall part lists are retained with those meshes as well. Each rebuild
  clones the mutable face/UV/projection state, so a palette or facade treatment
  cannot leak into another building or a later camera crossing. Prepared
  authored skins also retain a bounded set of facade/roof meshes by local
  footprint, entrance, facade height and emblem identity. Their texture owner
  holds the skin; weak cache ownership releases the geometry with that owner.

Tests: `peek_drag`, `feet_anchor`, `shell_variants`, `rock_yield`, `health_bar`,
`tilled_bed`, `still_frames`, `chunk_index`, `building_overlay`; also
`tools/sprite_audit.js`.

- Approved replacements are resampled from original generated crops at the
  24px art grid, never enlarged from a finished 16px export. The world-art
  importer records `resizeSheet` for compatibility frames in migrated sheets;
  selected frames are then replaced from original sources. Palms and shells
  use 24px cells at 4/3 display scale. Tall shrine frames use 24×36 cells;
  their scale compensates for the larger source grid,
  preserving their established screen footprint. Legacy unrelated sheets and
  building or multi-cell canvas dimensions remain separate from this rule.

- The shared mineral rock set uses a slightly warm grey palette and high
  three-quarter overhead view. The generic `rock_variants` sheet has
  24px cells forming fifteen adjacent small/large
  material pairs plus three extra plain-stone pairs. `mineralRockArtFrame` selects the matching gem deposit or ore tier,
  plain stone for ordinary cave rubble,
  and flint when marked `rockMaterial: 'flint'`, including flint-bearing L1
  cave rubble. The flint mark takes precedence over the generic cave variant. Partial
  cover (`sightBlocking: true`) selects the taller boulder silhouette.
  Regular rocks and boulders both use native 16px frames at 80.96% of scale 1.6 (`ROCK_WORLD_SCALE`; placed
  stones 1.408, the produce icon); their height
  difference is authored into the DG-style atlas (8 columns, 9 rows).
  Outside authored rock zones, wild rubble shares
  the four generic plain small shapes and skips biome tint; planted crop stages
  and inventory icons retain their existing art. A stable id hash selects plain
  stone shape independently of biome, mining quantity and small/large size.
  Mining quantities retain their existing variant tables.
  Thirteen stone contexts use an environmental design from
  `rock_variants` frames 52–64 (Strip Mine and Abandoned Quarry share the
  frame 60 cut cube, which `RogueObjects.ZONE_ROCK_ART` keeps on the map): Stone Garden, Broken Masonry, Flint Field, Broken Depot,
  Seep, Work Yard, Black Ring, Pirate Cove, Strip Mine, Stronghold Quarry,
  Crater Quarry, Abandoned Quarry and Mystic Reef. Color, moss and weathering carry
  the place; Work Yard uses a cut stone slab and Crater Quarry has a glowing lava
  seam painted into the sprite. These contain no collectible mineral inclusions.
  The same 16px
  frame uses the same `ROCK_WORLD_SCALE` for small stones and sight-blocking boulders.
  `ROCK_VARIANT_ART` owns these scales; placed rocks draw their 16px produce
  frame at 1.408×, comfortably inside a cell. Map rocks draw only the bigger
  plain shapes (`ROCK_VARIANT_ART.plainFrames`); the smallest plain stone is
  not a map rock. Every ground stack, loose Rock included, wears its inventory
  icon (`groundStackArt`) at `GROUND_STACK_ART.scale` (1.2×), a pickup smaller
  than its cell.
  These display sizes leave mining
  quantities, occupied cells and cover behavior unchanged.
  Named context/variant fields resolve the theme, with legacy zone-object
  frames 64–71 as a fallback. Gem, ore and explicitly flint-bearing rocks always
  retain the shared material silhouettes and readable inclusions.
  One 144×264 atlas holds 65 used frames and one empty trailing cell: shared material/shape pairs 0–35,
  neutral zone pairs 36–51, and environmental designs 52–64. The source
  images and `extra_assets/inactive/assets/Objects/Rocks/export.cjs` rebuild the atlas.
  All earlier approved art remains available: `rockStyle: 'plain'` selects the original
  neutral zone pair where one exists, otherwise the common plain shapes;
  `rockStyle: 'shared'` always selects the common plain shapes. Stronghold
  wall segments retain their connected wall art and physical behavior.
  `ZONE_ROCK_THEMES` owns multiply colors: shared/neutral art automatically
  inherits its supported zone palette; a named `rockTheme` selects a palette
  explicitly and `rockTheme: false` keeps neutral colors. Other zones use
  regular neutral rocks, including older records with legacy decoration frames.
  Recoloring preserves frame/material/yield identity,
  and never double-tints the authored themed sprite. Thus new zone palettes
  require no copies of every ore and gem sprite.

## Lighting and streets

- Exploration fog is optional and off by default. The menu's **Fog of war**
  button applies immediately and persists per device as `terracart.fogOfWar`.
  When enabled, unknown surface ground has a neutral grey wash with a dense
  interior and smooth, wispy frontier. Exploration continues to record and save
  while the wash is disabled. This setting does not affect cover visibility,
  night lighting or cave darkness; underground never draws exploration fog.

Surface daylight follows the player's local sun with a 30-minute extension at
both dawn and dusk. Nighttime ambient luminance is 10% brighter, blending back
to the existing noon level. The circular reach indicator keeps half its added
light; the smooth player glow carries the other half, preserving nearby
brightness on the surface and underground. This compensation fades beyond
the reach rim within the existing player-light radius.

- An object put down inside the view fades in (`Render.arrivalAlpha`): one
  whose first drawn frame finds it nearer the anchor than the inner view, a
  cell short of the visible rim at the live zoom, rises from clear to whole
  over `UNMAPPED_REVEAL_MS`, sprite and contact shadow together, and a still
  frame keeps reconfiguring it until it is whole. That is what a late Overpass
  bin's detected trees, a spawn pass on a tile already on screen and a rebuilt
  tile's new records do; an object first seen at the rim walked in and draws
  whole at once. The first-seen stamp is kept per record in a WeakMap, never
  written to the record (which may be a save record), so a record fades once
  in its life. A record the pass builds afresh every frame (`placedAs`'s
  street lamps, scarecrows and fires; a stump's view) is keyed through
  `Render.mintedArrival` by kind and id instead, kept only while it is drawn
  frame to frame; keyed by identity it was new every frame and never drawn.
- `Visibility` owns current cover, separately from `Fog`'s saved exploration.
  Only cave terrain walls fully block sight beyond their cell. Bushes, hedges,
  short walls, larger standing trees and rocks marked `sightBlocking: true`
  provide partial cover; nothing on screen marks the covered area. Small
  rocks and the smallest tree saplings provide no cover. The facing blocker
  stays visible. Any cover (`Visibility.hidden`) removes the actors behind
  it — creatures, peers, coins, shots — with their labels, shadows and
  target affordances. Scenery (objects, plants, crops, traps, hazards) and
  the ground stay drawn and tappable in the shadow so the player keeps their
  bearings; full cover removes scenery as well.
  At zero energy, cover stops hiding actors/scenery; it returns on revival.
  Physical cover for enemy sight is unchanged.
  Cover queries always originate at the player's body, including during camera
  peeks. Rays read a dense typed-array cover grid, never per-cell key
  strings; the object rescan is gated by a signature (night state included) and
  a one-second refresh for slow in-place edits. The per-ray cache clears
  whenever the body moves, so render passes test `Render.coverHidden` only
  after their view-box cull: a ray per off-screen fish spot, coin or X across
  the tile ring once cost most of a walking frame.
- Lantern (`evertorch`) uses the shared player-light collector and torch radius with a blue
  `Lighting.KINDS` row. It takes visual precedence while both lights burn;
  neither expands interaction reach. Its stock carryable-lantern icon comes from
  Medieval Furniture and uses the shared inventory/offer/toast renderer.
- A held Starflower (`starlight`) is the same collector at the torch's radius
  with a paler, colder, lower-peak row that barely shimmers; a burning Torch
  or Lantern takes precedence over it.

- The GPS ring is ground paint under the lightmap, so the fix carries a small
  paint-only `gps` row of `Lighting.KINDS` (`collectGps`): a warm-white pool at
  the fix, faded with the ring (`Render.gpsMarkerStyle`) in a few steps, that
  keeps the ring readable at night and underground. Like staff bolts it is
  never counted by `brightnessAt`, so ghosts ignore it.

- Gas uses a translucent cell-bound pixel cloud above world sprites and below
  lighting and fog, clipped to the world viewport. `GasRender` eases density
  changes over 320 ms while the simulation diffuses once per second. Drawing
  reads a cached field snapshot and performs no texture creation or readback.
  Each `MushroomGas.KINDS` row owns its colours (confusion bright yellow,
  poison green, paralysis blue); an opacity floor keeps even a thin fringe in
  its colour over a dim cave floor. Mushroom projectiles use the same cloud
  painter and confusion palette, at three-quarters of a cell wide.

- `lighting.js` owns the sole lighting pass: additive source cookies composed
  into a lightmap and multiplied over the world. Canvas is the default compositor;
  the opt-in GPU compositor below consumes the same shapes and light gains.
  Do not add darkness passes or dim sprites
  again. Its screen-attached base (ambient plus player ramp) stays baked while
  walking; the player circle follows movement inside a cell without cell-change
  fades, keyed and drawn on the whole pixel the body sprite lands on (a sub-pixel
  easing step repaints nothing).
  Reach and street restoration follow movement within a cell, independently of
  camera peeks. Canvas and GPU share one circular mask, rebuilt only when its screen position,
  radius or viewport changes. Stable world cookies use padded caches
  by their exact whole-pixel phase. The Canvas reach gradient retains its
  coloured mask until its source/revision, position, radius, viewport or
  lighting profile changes; moving world lights do not recolour it.
  Player-attached, breathing, flickering and
  transient lights keep the individual stamp path. The full-frame key gates
  before every canvas call. Reach lighting uses a circle centred on the player's
  whole-pixel screen point with the interaction radius. `cellInReach` accepts a cell exactly when its square overlaps the
  circle; tangency alone does not count. The base circle is reduced to match
  the old centre-tested cell footprint when standing at a cell centre. Smooth
  movement still changes which boundary cells overlap. Each Inner Light upgrade crosses only
  the next projected cell-square overlap threshold, unlocking tied cells together.
  Upgrade thresholds use actual row grid widths, including the differently aligned cells at tile-row seams;
  the established nominal base radius remains unchanged,
  and are cached by the containing cell and projection. Depth and blindness
  adjust the base radius before upgrades, so every upgrade adds reachable cells; blindness also
  scales the profile's ramp and plateau levels by the same fraction (`Lighting.dimSight`),
  so the player's own light dims as well as shrinks while the ambient floor stands. Light conveys reach and live POIs without outline rings. The radial player glow uses
  `PLAYER_OUTPUT_K = 0.44`; the added circular reach light is halved by
  `REACH_OUTPUT_K = 0.5`. The smooth player glow carries the removed half,
  preserving nearby brightness on the surface and underground. It fades beyond
  the reach rim within the existing light radius.
  Day/night leaves the reach plateau bright;
  caves ignore it.
- Indoors (`scene.homeInterior`, non-null while the player stands on one of
  Home's cells) `paintIndoorMask` fills the lightmap outside the house with
  `HomeArea.HOUSE.maskColour` at `maskAlpha`, the house cut out as its exact
  roofless silhouette: the exterior ring swept by the walls' drawn height
  (`indoorSilhouette`, filled nonzero, so an L-shaped adopted house keeps its
  notch dark; `liftPx`, so the lift is screen-up at every heading, and the
  drawn height alone, never plus the wall thickness). Home starts with one
  storey; its saved upgrade selects two storeys for both walls and mask. The
  mask reads the roofless model's `height` (`interiorGeometry` sets it to the
  cut wall height), never the skin's roof peak or the cached exterior shell's
  height on entry or after upgrading. Low-poly interiors pass
  their actual `wallOutset` to lighting so the cut expands with the exterior
  wall in the ground plane before lifting; prism walls retain their footprint. The cut's edge feathers
  `maskFeatherPx` into the room across the walls' outline, built on the
  mask's own layer (`indoorCuts`), so no seam of lit ground shows outside the
  walls. The frame key carries the interior and its lift, and the GPU
  compositor stands down while the mask is up. Masks compose over the lights;
  only sources add.
- Add sources through `Lighting.KINDS` / `sourceKind`; point-source collectors
  cull by viewport plus light radius, not sprite bounds. The POI pad and the
  `poi` light together mark a real map POI: a loose crate and a generated
  barrel or pot (`o.barrel`, no `poiClass`) get neither. Use the existing
  derived luminance/contrast controls; remeasure the plateau ceiling before
  raising it.
- Radiflor (the saved `golden_flower` wildplant) selects the `radiflor` light
  through `WILDPLANT_RULES.light`: a steady warm pool reaching 1.5 cells.
  It joins the normal wildplant light scan, including flowers just beyond
  the sprite cull. Picking the flower removes its world light; carrying it
  does not light the player.
- Furniture light is selected by its metadata `light` through `sourceKind`:
  `furniture_lamp` reaches 2 cells with steady warm light; `furniture_candle`
  reaches 1.5 cells with slight warm flicker. Placed furniture emits only on its
  saved depth inside the active Home's owned cells (`PlacedFloor.furnitureIndoors`);
  outside pieces still render. Generated underground quarry lamps also emit on
  their own depth until their picked-ledger entry removes them. Both sprite and pre-cull scans offer furniture, so
  off-screen fixtures can light the room edge. The metadata `lightFrameY`
  emitter is seated with the frame's trimmed bounds and furniture scale,
  then follows the existing `dyPx` / `liftPx` mechanism at every map heading.
  Pickup removes the normal object and its light on the next object draw.
- Waystones draw their own 16px standing-stone sheet (`waystone`) at the
  shared small-rock scale: frame 0 dormant, frame 1 with the carved spiral
  glowing. The per-draw material hook selects the frame from
  `Waystones.isLit`, so activation reads in daylight in Canvas and WebGL;
  cached geometry remains valid. `Waystones.isLit` also gates the steady ivory `Lighting.KINDS.waystone` source, including permanent
  completed sets. Unlit stones emit no light and no daily-availability pulse.
  The same inset contact shadow as mineral rocks grounds the stone's footing.
- Streets restore metre intervals along each transportation line, keyed by
  `Streets.lineKey(feature, lineIdx)`, clipped to tile spans. Keep reach tied
  to the player and visuals keyed by `Streets.epoch`; do not add per-cell road
  state. Without the Engineer's Ring a street restores only by tap, one
  `Streets.TAP_SECTION_M` rung per tap (`_roadSectionAt` / `_tapRoadSection`,
  sharing the sweep's line catalogue `_streetLinesOf` and restore-and-bank
  path `_restoreStreetRuns`). The player holds position as a hammer (1.5 seconds at Wood, scaled by tier)
  kicks up gravel at the tap. The section and its metres are credited on completion.
  The reach/dwell sweep and walk-by lamp visits
  run only while `Gear.roadAutoRepair(save)` holds, and the sweep also waits
  for `Trail.repairEnabled(save)` (the first road-tap decision); disabled
  sweeps clear sight history, so startup, GPS fixes and body movement cannot
  repair on their own. Walking paths are pre-repaired: every
  `Streets.restoredList` caller passes `Streets.isWalkingPath(tags)` (a lamp
  its `path`) as `pre`, which answers the whole line restored, and
  `_visitStreetLamps` lights path lamps without the ring.
  The reach sweep rejects tile squares outside the padded reach, then
  caches eligible line records, bounds and tile spans on each tile entry. A new
  entry or replacement `layers` array invalidates the geometry, so a cell move
  rejects distant lines without walking their vertices.
  Feather only the restored band's edge, with a hard-edge fallback.
- Source-geometry road bands own all paving, in the game and map review.
  Raster road/path cells paint one shared backdrop type for both colour and
  biome texture (`Render.roadBackdropType`): explicit street ground, then recorded
  source landcover (`roadUnder` / `pathUnder`), then the surrounding biome and grass. Never paint raw road colours or separate path
  pebbles beneath the band; their grid edges read as a second road.
- Map review uses cached flat source building polygons with the shared building
  face colours and a thin outline. Surrounding ground replaces raster building
  floors beneath source footprints; synthetic floors keep their treatment.
  This static preview omits runtime roofs, walls, lighting and saved restoration.
  At zoom 17+, cached role symbols replace legacy building sprites, with one
  marker per footprint and collision suppression. Shop glyphs share the game's
  sign table. Creatures freeze the shared idle pose and retain mirroring, size
  and elite palettes; plants share `Render.plantPlacement`. Pressure plates
  show the current mechanism frame; intentionally invisible objects do not
  become missing-art markers. Pirate sand's review tint is opt-in.
  Path variant names use a single canvas with tangent-aligned, upright halo
  text at zoom 17+, including unnamed paths. Length, bend and collision checks
  suppress clutter; source names join at zoom 19+ where they fit.
  Hidden terrain, spawn-gate and Nexus diagnostic images rasterize on first
  enable and are reused until the reviewed world is rebuilt.
- Native RA ground materials follow resolved landcover. Grass shares the Orchard
  family; Residential retains its light slate; Rock uses cold slate. Commercial uses the original
  R01/R02 square concrete interiors. Churchyard, Tar Yard, Grove, scrub, trimmed
  rocky ground and selected Nexus textures all use their own masked interiors.
  Water layers last to preserve its authored banks. Map review selects the same
  material interiors without geographic transitions. Mountain boundary artwork
  still follows its separate neighbour mask above the transitioning substrate.
- Larger source-road bands cover smaller ones in both unrestored and restored
  rendering. Complete materials composite in ascending physical width, with a
  full-band knockout before each larger layer so transparent cobble gaps expose
  terrain rather than smaller-road stones. A restored smaller road is clipped
  by larger base bands even where those larger roads are unrestored. One pooled
  width canvas joins the existing material/edge scratch canvases; rebuilds keep
  their normal time-sliced cache and upload path.
  The optional `scene.roadVariantSeams` visual study adds flat theme cuts and a
  narrow pale transverse joint with a dark bed at adjacent material changes.
  It is off in normal play. Seams share road-width occlusion and water/building
  keep-outs, and restored seams appear only within restored intervals.
- Lamp sites use source-road geometry to remove nearby-road clutter before
  the renderer creates sprites/lights; generation reserves no lamp cells. A
  two-cell spatial hash of road segments rejects a foot within another road
  band plus 0.5m clearance. A one-cell lamp hash removes other-road posts closer
  than one cell, preferring the wider road then stable lamp identity. Equal-width
  collinear continuations retain their posts; retained IDs, spacing and credit
  are unchanged. Buffered source geometry handles road clearance at tile edges;
  post-to-post deduplication applies within each owning tile. Existing ready-entry
  caches avoid per-frame scans; no global density reduction is applied.
- Road-variant influence ground has no colour wash: a per-cell overlay has no
  transition and read as a second grass on square cell edges. The variant's
  terrain carries its ground; a row's `groundFamily` redraws its recorded
  influence cells, and its minor-road cobble gaps, with that `GroundMaterials`
  family and its native transitions (Haunt: RA `brownSoil`). Home, Nexus, caves,
  discarded areas, water and buildings retain their appearance. It is
  render-only, like zone ground textures.
- The debug menu's **Variant ground tint** toggle persists across reloads. Its
  translucent ground overlay shows the nearest road variant's primary cobble
  color, including extended dressing outside the reserved corridor. Nexus cells
  use their dominant material color; Home, cave and discarded cells receive no
  road tint. It samples only visible cells, caches nearest-road queries, and is
  hidden underground without changing generated terrain or spawn ownership.
- Roadside directions are a fingerpost at every junction where two streets
  meet (`StreetSigns.candidates`: either end of a road, one sign per junction
  point, none at a dead end or where a street only meets its own next
  section) and at most one board per compass heading (the nearest road that
  leaves that way), its post planted in the verge cell at the corner between the two
  roads (`StreetSigns.cornerSeats`, stepping outward when that cell is taken).
  It is drawn as retained solids from `StreetSigns.ART`, on the mesh path the crates take
  (`Render.drawRoadSignMeshes`, `WallPerspective.prism`, one group of its own
  on the wall sheet's white texel so flat cel colours tint it): a square post
  standing straight on the ground with no footing, about a cell tall, and one
  thin vertical board per listed heading, an elongated pentagon with a pointed
  end, never an arrowhead, that points along its road in world space. Boards
  hang one under another from the post top, a board height apart, the sign's
  own id choosing which heading takes the top (`StreetSigns.rows`), and the
  stack compresses so the lowest stays above the ground
  (`StreetSigns.rowTop`). Each board roots on the post's own face (its corner
  for a diagonal), so no solid reaches inside another and draw order never
  shows a root. One part per solid, every part supported at the post's foot,
  so a board pointing at the camera draws over the post, one pointing away
  draws behind it, and the sign sorts against the player as one. The wood is
  the cel wall sheet's own wood slots (`WallMaterials.texel`), grain up the
  pole and along each plank, under a grey tint per face: a cel step by
  outward normal (`StreetSigns.faceTint`, a west light) and, on the post, a
  step darker for each lower third (`ART.bands`); heights project straight
  up like every low-poly solid, and a compass turn
  reveals a board's other faces instead of turning a flat picture. The foot
  keeps its sub-cell seat in the junction corner (`StreetSigns.cornerSeats`). The
  sign record alone owns the tap, the cell and the shadow; a tap on its drawn
  triangles from a neighbouring cell names it (`Render.tallPropHit`) and still
  lists the headings and route names, with a Look button per named street
  variant ([presentation](presentation.md)). `RENDER_SPEC.roadsign` keeps the
  contact-shadow flag and the sprite fallback: the post alone, baked from the
  same rows (`makeRoadSignTextures`) where the mesh path is unavailable.
- Small-road and path vector bands carry a variant-coloured 8% tint beneath
  their cobbles. The base pavement tile compensates for the road image alpha.
  Repaired metres record coverage-only base bands that erase the unrepaired
  band of their own width, so restored joints show bare ground with no
  translucent bed or tint beneath the stones. It follows exact road widths, larger-road
  occlusion and water/building keep-outs. The cached tint changes vector art
  only; the surrounding influence ground is untinted.
- Small-road and path surfaces use sparse, individually shaded cobbles with ground-revealing
  joints, the approved study's layout at 9px cobble pitch (`WorldGen.COBBLE_PX = 9`,
  `SPARSE_SCALE = 3/4`, 144px repeat). Every road and path width in
  `WorldGen.roadWidthM` / `roadOverlayWidthM` is an integer multiple of
  `WorldGen.COBBLE_M` (9px = 1.96875 m: footway/cycleway/pier 1, track 2,
  street/minor/service/pedestrian 3, tertiary 4, secondary 5, primary 8,
  motorway/trunk 9), so bands align to whole cobbles without partial cobble edges.
  Each theme has its approved colour (a `ROAD_THEME_MIXES` theme, Way of Variety, gives each cobble one of several theme colours off its layout slot); unrestored stones retain 70% colour
  saturation, while restored stones use 115% of the theme saturation, fill
  every missing cobble at the same positions, and grow 15% about their centres
  (`REPAIRED_STONE_GROWTH`; Hedged Lane setts deepen 7→8px) for tighter joints. Unrepaired paving uses 62% overall
  opacity and a faint 8% theme tint in its joints; its decay reads through
  missing pieces rather than fading — about a third of the cobbles survive (40% of formal setts),
  with fewer surviving
  medium-road setts/dividers and large-road slate plates. Both states keep the approved Promenade light–dark contrast, except Hedged Lane,
  whose formal setts use a narrower tonal range. Its equal stones follow staggered
  courses with tight transparent joints; repairs fill the missing setts.
  Pottery Road mixes the two shipping clay-pot body colours, terracotta and
  sandy ochre, retaining source texture and shading in both repair states.
  Palette pixels are calculated once per cached theme/state, never per frame.
  Orchard Lane's shared warm source uses solid sandstone faces. Burned Row keeps
  its solid charcoal surface and ember warning. Rail ballast stays solid.
  Medium and Large roads never receive variants or cobbles: `RoadSurfaces`
  selects their fixed material from source road class and restoration state.
  Medium roads use small ancient stone setts inside broader worn dividing
  bands. Weathered sections lose stones and shoulder chunks; repair fills the
  same paving pattern. Soft neutral soil/stone shoulders reveal the actual
  landcover, without baked grass or moss. Large roads use fine broken slate
  plates around a turquoise scar before repair, then a quieter ancient conduit
  with thin paired channels, subtle slab joints and small native rune glyphs.
  Native grain and glyph pixels are baked by `tools/build_road_surfaces.py`;
  materials are cropped once on asset load, without rebuild-time pixel reads.
  Route detail follows original-way arclength and bounded bend joins across
  camera moves and repair cuts. Detail polygons and strokes share the owning
  interval's round road joins and flat repair-end clip. Equal-width crossings
  assign one interior paving owner and open side channels at branch mouths;
  source endpoint caps cannot suppress adjoining paving. The map-review tool
  uses the same detail compositor. Interrupted rebuilds release saved detail
  clips before reusing their pooled canvases, and a back-buffer's own
  composite mode never stays switched across a slice yield (each knockout
  stroke restores it), so a dropped job cannot leave the next one erasing. Restored intervals
  remove the old base surface/decor while retaining
  its geometric mask for larger-road occlusion, so the scar and missing pieces
  cannot show through the restored surface. None of this repaints grid terrain.
  Commercial ground uses original square concrete, independently of road stone.
- Opaque selected terrain supplies its dominant ink for existing fills,
  sampled once per material when the atlas loads. `SELECTED_TERRAIN` maps landcover
  to selected ground centers; `ZONE_SELECTED_MATERIALS` assigns every Nexus variant without
  changing ownership, props, trees or gameplay. Keep the existing transition masks.
  Stacked native masks own surface edges. Underground, structural floors, tilled
  beds and unmapped fog retain their dedicated fallback materials. The MD/LG
  roadside buffer has no ground material of its own; it shows the local biome.
  Houses keep their existing floor owner. Temple polygons use F02 weathered RA slabs
  until activation, then F03 pale restored slabs; tar sanctuaries bake a dark palette
  onto the same source tiles. Existing coping, foundations and rune illumination remain.
  Their patterns share the world-phase anchor and do not receive a second procedural grid.
  Castles use native DG interleaved slab modules;
  quarries use the baked cold-grey RA grain across natural ground. Bordered slate
  belongs to constructed floors, not the quarry ground plane; its repeated joints
  compete with mineable rocks. Tilled beds keep their inset,
  furrows and watering overlays over RA soil. Piers retain water beneath RA timber.
  Water uses eight explicit center crops from the Wastelands RA water sheet (64px
  frame stride), never the transparent bank family. `sources.json` records every crop,
  palette and composition; `tools/build_selected_terrain.py` reproduces the strip.
  No per-cell pixel reads or new resource-looking decorative sprites are introduced.
- Road materials repeat in world space inside the existing vector masks. Their
  source texture replaces procedural stone grain, mushroom spots and slime
  decoration; geometry, widths, keep-outs, rail furniture and edge transitions
  remain owned by the road overlay. Burned Row retains its ember warning;
  RoadSurfaces owns the fixed Medium/Large material and route-detail passes.
- Path paving and lamp palettes follow the assigned segment intervals. Scenic
  geography still owns restoration bonuses; first-walk stories use the assigned
  theme on the restored segment.
- Medium/Large roads retain the dusty grid-ground treatment across their
  existing suppression buffer, including after restoration. The ground uses
  the road buffer mask (excluding parking-only suppression), on the surface
  and outside water/buildings. Dry wasteland texture with sparse baked
  turquoise gem/star flecks replaces lush biome detail there. Flecks are
  static paint, never light sources. This render-only roadside palette is
  independent of the fixed paver/scar/conduit road surfaces and never enters
  variant selection or dressing.
- Churchyard and every Old Stones Nexus variant use purple RA earth; Tar Yard
  and every tar Nexus variant use smooth neutral-grey RA ground. The atlas bakes
  these palettes once, with low-contrast grain for tar and no paving joints.
- Old Stones uses grey-purple ground, stone dust, lichen and pale lavender
  lamps, distinct from the turquoise rift palette.
- Generate lamps on paths and Small roads from `Streets.lampSpacingM()`
  (33⅓ m on Small roads; paths use half that spacing and retain a 50 m minimum
  line length, independent of restoration ladder goals), with sparse lamps on Medium/Large
  roads. Street variants tint emitted light; an enclosing nexus takes precedence.
  Suppressed roads retain their own turquoise emission even inside a nexus.
  Standing lamps use `StreetLights` to select hanging lanterns, street lanterns,
  fire pedestals, green orbs, paired candles and standing flames by route theme, with native Rogue lit/unlit
  assets as the fallback. Themed silhouettes bake an unlit texture once at load:
  lantern glass and orbs darken, and candle/brazier flames disappear while their
  supports remain. Flame pixels flanked on their row by the vessel become cold
  ash rather than air, so an empty bowl never shows a hole. Both states share frame dimensions and ground-contact bounds.
  Only restored lamps visited within the last 24 real hours emit light. `RENDER_SPEC._streetlamp`
  and `Lighting.collectLamps` share this table's scale and emitter offsets. Their source pixels and contact seating stay in
  the normal object renderer; there is no alternate foundation painter
  or per-colour lamp bake. The hanging lantern
  uses the shared palette bake to colour its bottom contact ink as wood;
  its source alpha and contact bounds stay unchanged. Road restoration
  retains its existing site data. `save.lampVisits` stores the last visit time:
  lamps fade toward half brightness, then switch fully off at 24 hours, including
  offline time. Missing or pruned visit records mean unlit. Returning on foot
  relights restored lamps through the existing visit pass and credit rules.
  The frame cache expires at the earliest visible lamp deadline, so standing
  still cannot delay extinction until the next minute bucket.
  Variant and Nexus colours tint emitted light through `Lighting`, not the
  lamp image. Screen-space emission anchors use `StreetLights.ART` per silhouette,
  falling back to `RoadOverlay.LAMP_LIGHT_OFFSET_CELLS` and `LAMP_LIGHT_RISE_CELLS`.
  `Lighting.liftPx` rotates the offsets into the map frame, keeping radiance
  aligned through camera rotation without depending on a retired canvas size.
  Collect/cache lamps about the camera anchor, only after tiles finish loading.
  Lamp anchors sit 0.5 m outside the vector road boundary, using
  `Streets.LAMP_EDGE_CLEARANCE_M` beyond half the drawn width. Their continuous coordinates and arclength identities are
  independent of the grid: lamps reserve no cells and add no planting or
  scenery exclusions. Existing terrain and access rules still apply.
- Restoration ladder rewards use `Trail.PRIZE_CONTEXT`; the first reward offers the fixed
  `Trail.firstWeaponChoices()` row. Its earned choice remains in
  `save.trail.firstWeaponPending` until selected, so reloads preserve it while onboarding
  delays its presentation. The second reward uses `Trail.secondDistanceChoices(save)`:
  nine Throwing Spears, the next useful Boots tier (Wood first), or three Pairys; fully
  upgraded boots use their normal duplicate-gear cash value.
  Synthetic loot classes need both a `CLASS_MAX_TIER` ceiling and a branch
  before item resolution. Cash rewards have no `slot`.

Tests: `lighting`, `lighting_player_circle`, `streets`, `street_lamps`, `road_overlay`,
`trail`, `loot`; also `tools/layer_audit.js`.

- Cave pressure plates use a low-opacity floor mark revealed within one body
  cell. Plate-controlled gas outlets use one cached metal-grate texture and
  the existing gas-cloud renderer; both grate and plate sort as ground objects.

### GPU migration candidates

Phaser AUTO already uses WebGL for sprites and Graphics when available.
Measure CPU work and uploads before replacing another renderer. Moving lights
and flicker can trigger Canvas blending and a full lighting texture refresh.
The lighting prototype (`?gpuLighting=true`) moves composition into Phaser's
WebGL context. `lighting.js` supplies cached source canvases with repaint
revisions and crop positions; `lighting_gpu.js` uploads changed sources and
composites them into a retained GPU lightmap. The circular reach mask receives
its radial colour before composition; cover composites last. Explicit
premultiplied-alpha blend factors preserve Canvas additive semantics.

The prototype defaults off. Unsupported renderers and compositor failures use
the Canvas path. `LightingGPU.status(scene)` reports the active backend,
fallback reason and upload/composition counters. A successful fallback is not
a GPU benchmark. `tools/probe_gpu_lighting.py` compares both modes under the
same scripted lighting and camera changes. Target-device visual, frame-time and
power measurements are required before enabling it by default; lower CPU time
alone does not establish a battery saving.

Dense gas Graphics are another profiling candidate; exploration fog is lower
priority because it defaults off and changes mainly with cells or state. Roads
and static terrain already amortize rasterization through cached textures and
sliced rebuilds; replacing them with live geometry is not inherently faster.

`tools/probe_wall_perspective.py` compares a dense nine-castle fixture under
continuous injected device heading. It records frame CPU time, render submission,
wall update time, and texture/buffer calls where WebGL is available. Run identical
browser/backend settings against separate baseline and candidate servers.
Headless CPU timings do not establish handset GPU time or a 120fps guarantee;
validate on the target device before making that claim.

## Reviewed building exteriors

`AuthoredBuildings` maps saved gameplay roles to reviewed closed meshes. Regular
residences use pitched Pixel Plains stucco/plaster houses or log cabins with
yellow roofs, selected deterministically by house ID; shop themes use signature roof colors on market or
city storefront models, and forts use the copper-roof city gearhouse inside the
existing palisade. Home, shop inventory, ownership, tiers and wizard story gates
continue using their existing saved identities. The full mapping is maintained
in [low-poly building styles](../art/lowpoly-building-styles.md).

Source images load through `ASSETS`. `AuthoredBuildings.prepare` registers the
models and bakes shared materials and roof palettes; the game bakes each model
on first ask instead (see the performance notes above). In a full
preparation batch each source atlas is read and indexed once; its roof colors
reuse that index, and the scratch arrays are released after preparation. A
model baked on its own reads its source itself. `test/authored-startup.cjs`
checks runtime pixels, geometry and plaque parity against a source baseline,
and reports source reads and preparation timings separately. Cell rebuilds
clone cached faces (once per building while it stays in the window) and skin the procedural lot-outline shape with them: walls on the lot ring, the
roof over the lot (`BuildingLowPoly.authoredOutline`, details in the styles
doc). A shell fit inside a lot leaves its plank floor showing as a deck, so
only wizard towers and the fort hall keep whole fitted shells. The depth
renderer's per-face `shade` lights slopes the source art never painted. No pixel
reads or canvas texture creation occur during placement or compass updates. Home switches to
its existing interior walls and floor while occupied. Castle/turret/wreck models
and the Canvas fallback remain available through their existing render paths.
Wreck masonry uses rounded, irregular fieldstone pixels with broken highlights;
its footprint floor stays dark with sparse, low-contrast rubble. The shared
`wreck-plinth.png` atlas is rebuilt by `tools/build_wreck_plinth.py`.

`AuthoredBuildingRenderer` reuses one depth target for the scene. On WebGL
context restoration, Phaser rebuilds the target's texture and framebuffer;
the renderer discards its raw shader and vertex-buffer handles and recreates
them, their locations and the derivatives extension before drawing again.
Lost-context draws are skipped. The scene removes its restore listener on
shutdown. `test/authored-context-browser.cjs` checks two graphics resets with
authored shops and wrecks together, requiring identical restored world pixels
and no GL errors.

The PP restyle uses registered source-sized PNGs, preserving the existing mesh
UV coordinates and alpha silhouettes. Native PP flat-shop models remain available
to art review tools, but are excluded from residential selection. Source
provenance and viewer commands live in the low-poly building styles document.

## Footprint building styles

The default house and fort architecture comes from `building_styles.js`, using
source building polygons rather than a freestanding sprite. `Render` owns the
role and shop-line style tables: plaster terraces for residences, brick for the
blacksmith, Japanese roofs for traders and book/pet shops, stepped pyramid roofs
for the wizard and potion/relic shops, and low broken walls for wrecks.
Forts take no footprint style: see the fort paragraph under World layers.
Restoring a building changes its material and geometry together. On the retained
WebGL path, the overlay passes its claim result into `BuildingLowPoly.recipeFor`.
`RESTORED_ROLES` holds every restored design; `LOOK.restoredRoles` lists the live
ones, currently only the relic shop. It uses straight Pixel Plains walls, door
and windows (`LOOK.facadeVariant='A'`) under a red roof, and its chimney samples
the ground-wall texture. The shared cel atlas is built once per material recipe
with no pixel readback. See the [low-poly styles](../art/lowpoly-building-styles.md)
for cell and cache rules.

`BuildingOverlay` emits retained prisms only when footprint inputs or restoration
state change. Roof insets stop when narrow or concave wings cannot support another
level; they never scale toward a centroid outside the building. The existing
source data exports individual rings, so courtyard holes are not reconstructed.
Source polygons without surviving house icons still receive architecture. Home
and synthetic houses without polygons get a bounded square footprint using their
existing area and ground anchor. A house sprite hides only after geometry has
actually been emitted; interaction cells, shop signs and delivery badges remain.
Badge elevation reads the emitted building height. Geometry remains in the existing
building background layer below actors, including on tall roofs.

`?buildingArt=legacy` selects the original sprites. Omit the query or use
`buildingArt=procedural` for footprint architecture. This per-page selection is
not saved. Original sprites also supply restoration cards and Home icons.

## Bush and container artwork

The effective Rogue asset registry owns each bush and container source.
Ordinary bushes use `assets/ArtTrials/RogueObjects/bushes-olive.png`; brambles,
standalone hedges and pots use the reviewed `ROGUE_PROP_PROFILE` exports.
Coastal palms and retained barrel atlas frames remain shared active sources.
Stable plant IDs select canopy frames. Berry textures bake red, teal or gold
fruit onto all eight olive canopies once at startup; picking retains the same
foliage frame and transparency. Both clipped-shrub aliases use
`assets/ArtTrials/RogueProps/flora-zone_hedge_single.png`. Connected hedges retain
their fifteen cardinal masks; their 3D material is a procedural leaf-clump
mottle in that sprite's olive ramp.
The legacy `assets/Objects/Hedges/` sheet remains the flat-renderer fallback.

`SELECTED_CONTAINER_FRAMES` in `loot.js` lists the active atlas frames shared
by map and popup art. Barrels use only the cylindrical frame 3; the square
variants are excluded. Crate popup icons and intact pots retain their stable ID-selected
variants. On the map, box containers use closed low-poly meshes from
`prop_lowpoly.js`, retained by `Render.drawLowPolyProps`; roadside fingerposts
(`StreetSigns.mesh`) take the same path in their own group. Mineral rocks always
use 2D sprites, above and below ground; the Rogue profile uses its reference
stone with colored ore veins and gem crystals. Rocks never enter the loose-prop
mesh batch. Crates retain all four frame variants in the active
`prop_materials` texture, currently
`assets/ArtTrials/RogueProps/flora-lowpoly-materials.png`. Its reviewed profile
export preserves the crate slots from `tools/build_prop_materials.py`. Crates share the wall renderer's
elevation projection and actor depth sorting at every compass angle. Movement
offsets cached geometry; rotation reprojects vertices without rebuilding
textures. Opened crates leave the mesh batch through the existing spent-object
filter. Inventory and
popup art retain their existing atlas icons. `POT_SMASHED_FRAMES` pairs terracotta pots with shard frame 0 and
cream pots with frame 3; zone, street and biome cannot change the broken pot's
colour. Selection does not change rewards, material identity, saved IDs or
restocking behavior.

## Generated castle geometry

Surface castle polygons use square corner towers through `FDRCastleLayout`
and `FDRCastleGeometry`. `CastleStyles.renderStyle` owns three visual families:
slate Citadel, warm sandstone Bastion, and pale stone Archive with teal pyramidal
roofs. The historical four-way castle hash and quest assignments remain stable;
the legacy ruin slot uses Bastion architecture instead of a separate ruin family.
`BuildingOverlay` draws intact architecture for standing castles and uses the same
profile for their courtyard floor. Unrestored quest castles use the shared house
wreck renderer instead. Citadels stand intact while enemy controlled; their skull
flags convey ownership. Castle restoration reveals the quest, and completing it
unlocks the usual daily tithe. Claiming changes ownership flags independently of
the architecture's restored condition.

Square towers align with the longer adjoining curtain, then shift eight game
pixels outward along the corner bisector. Their original seated base must fit
inside the footprint; only the two adjoining edges allow the small deliberate
overhang. Other boundaries and nearby towers still block placement. At an
obtuse corner one tower side follows its curtain while the other curtain joins
at its own angle. Tower crowns, decals, roofs and flared feet share this local
orientation. Curtains are clipped against the shifted tower shafts.
Merlons are solid geometry with open crenels and full coping support. Their
9.6-pixel-wide, 5.6-pixel-high teeth repeat every sixteen game pixels, leaving
6.4-pixel gaps. They retain the artwork rhythm with a broader, lower silhouette
regardless of curtain length; longer walls add teeth instead of widening gaps. All clipped bodies and crowns
of a source curtain share one sorting anchor, so a later fragment cannot erase
its own teeth at rotated headings. Towers and keeps have their own anchors.
These retained parts join the same world container and ground-depth sort as
props and actors in both north-up and heading-up modes. Courtyard floors stay
in the background; objects one cell north of a wall draw behind its raised faces.
A keep is placed only where its full courtyard clearance fits. Layout dimensions
and spacing are part of the bounded local-coordinate cache key. Source rings
up to 512 vertices can use the generated architecture without simplifying their
contours. Detailed rings (over 64 cleaned vertices) keep contained curtain strips
whole and clip only the pieces that cross the source boundary; they do not split
every strip along every triangulation edge. Exact convex fragments within a
curtain section are reunited after neighboring walls and towers are subtracted;
area and full-source containment checks prevent bridging gaps or notches.
Numerical subtraction slivers below 0.0001 square game pixels are discarded;
source vertices are not simplified to achieve this. The shared prepared footprint clipper
also supplies indexed containment checks for towers, merlons and keep clearance.
Wall fragments remain capped at 512, merlon candidates at 4096 and towers at 12.
A spatial hash keeps merlon overlap checks local. Inputs above the merlon
candidate budget use the contained tiled fallback without changing tooth size
or pitch. Source-edge
bounds reject crossing candidates cheaply, and canonical cached layouts skip
repeated topology validation. Cache keys alone round local coordinates to
0.000000001 game pixels, removing camera-translation noise far below the geometry
tolerance while computations retain full precision. Each wall reuses its nearby solids when hiding
internal faces. Curtain coalescing preserves the original footprint coverage.
Invalid rings, inputs above the vertex limit, or layouts exceeding the piece
budget retain the contained fallback. Its wall strips, battlements
and concave joins are clipped to the full source ring too: an inward normal
alone does not contain a strip at an acute corner or narrow notch. Contained
strips stay intact; clipped fragments share their wall's sorting anchor, and
an exactly convex union is retained as one prism. This preserves source-edge
coverage without treating surrounding map ground as part of the castle. Source
edge height buckets and segment bounds keep exact containment checks local on
detailed rings; offscreen strips are rejected before clipping.

Materials use a restrained cel palette, the preloaded FDR atlas's white patch,
and shared cel pixel materials from `tools/build_fdr_castle_assets.py`.
Family-specific slate, sandstone and pale ashlar courses use small chamfered
brick corners, lighter upper edges and darker lower bevels/mortar. Curtain
courses are six game pixels tall, with ten-pixel Bastion and tower courses.
Courses start at ground level so the lowest row remains complete. Flared tower
feet use the same world-space brick width as their shafts. Faux top lighting is
baked into the atlas, with extra upper-wall highlight headroom from a constant
material tint. Reciprocal baked attenuation preserves the dark stone foot while
the upper courses gain about 25% brightness, remaining darker than the coping.
Walls sample that vertical field from world Z without a separate dark base tint
or a runtime gradient; their brick dimensions stay constant. Vertical gutters
clamp the ground and sky values rather than wrapping a bright row into the foot.
Bastion uses taller sandstone courses. A 128-unit motif repeats inside a
224-by-64-unit tile, so ordinary curtain fragments can retain their source-edge
phase without adding triangles. Its 4/7 atlas repeat lands on exact texels.
Long sections split at motif boundaries rather than stretching their masonry.
Weathered masonry reserves colour headroom in the texture and compensates its
stone-face tint; olive growth retains the same baked lighting. Coping uses
softer edge bevels and small corner chips while remaining fully opaque.
Military
tower banners sample a forked cloth silhouette with a compact emblem; Bastion
centers its banner below the arrow slit, while Citadel places it beside the slit.
Cloth and emblem retain their existing decal triangles. The cloth tile leaves
its bottom fifth outside banner sampling. A separate opaque coping patch in
that tail gives raised battlement caps their bevels, with clamped gutters clear
of the shared white patch. Canvas treats only that subregion as opaque, keeping
banner cutouts exact. Military decks have their own tint.
Courtyard paving repeats on the existing cached ground canvas without adding
triangles. The style's paving descriptor selects Citadel's existing small pavers,
Bastion's quiet sandy slabs, or Archive's fine cream paving; family overlays are
preloaded once and share the pattern cache. Standing castles use intact materials;
the runtime no longer paints separate ruined-castle vegetation or damage floors.
The existing courtyard canvas also paints short world-fixed shadows from the
retained opaque stone and roof faces, plus narrow contact rims. A single
same-winding fill unions overlaps and clips to the courtyard; it adds no GPU
geometry, per-building canvas, pixel readback or rotation-time repaint. The
graphics fallback omits this optional ground treatment.
Upward-facing surfaces are light, vertical walls have broad flat
colours, and a single hard shadow band occupies the bottom four pixels. There
is no upper shoulder shadow or projecting crown shelf. Military keeps reuse
their two entrance-decal triangles for a door and two flanking banners, with
transparent gaps keeping the entrance clear. Four padded family/condition
frames use palettes read from `CastleStyles` by the offline builder. Citadel
uses timber double doors, as does Bastion. Seams and
hardware remain flat decals; the facade does not cut a hole in the wall or
change collision. Canvas joins each alpha facade's internal diagonal through
its exact quad, isolating subframes and preserving exterior transparency.
Archive towers use two arched window levels in the same wall decal; military
towers sample one arch from that shared tile. Archive towers and keeps use a
broader, quieter ashlar tile than their curtains, and flush dark double doors.
Their fully opaque tower tiles also participate in Canvas seam coverage.
Archive towers and keeps have four roof triangles over a closed flat cap in both
preview conditions. Runtime standing castles use the intact condition. Archive has no wood, galleries,
modeled roof framing or book banner. Four restrained teal face values reveal
each Archive pyramid peak without increasing its four-triangle roof. A shared
opaque ridge/eave tile adds restrained edge detail; keep roof rise scales with
its span to preserve tower roof pitch. Military tower crowns include the same shorter, wider
teeth on all four sides at the same sixteen-unit pitch. End margins absorb
remaining length, and side rows stop before the front/back rows to avoid
overlapping corner teeth. Wrecks retain the restored geometry: full-height walls,
towers and teeth, and complete roofs. Condition changes textures and colours only. Bastion's broader tower shafts
fill their square cutouts above height four; the same eight basal triangles
flare two pixels outward at ground level, without adding a plinth mesh or opening
vertical gaps at curtain joins.
Geometry and material faces are retained
through compass rotation, without per-brick tessellation, pixel readback or
per-building texture creation. The scene's normal map camera projects the
footprint and screen-up elevation; the concepts do not define another camera.
Canvas shares these faces and closes opaque triangle seams at surface boundaries.
Shared-edge coverage and texture transforms are retained until geometry or atlas
size changes. Original triangle batches and global coverage remain intact across
camera pans. Coverage expansion uses one inverse camera transform per frame,
not one per triangle.
Textured roof slopes share seam coverage only with other roof slopes, so the
pale underlying cap cannot expand beyond their eaves.
White-patch materials fill directly with their cel colour on Canvas; only the
textured cel materials need the shared tinted-atlas cache.

`node tools/castle-poly-budget.cjs` compares against immutable baseline
`0645a596`, recording module hashes and enforcing at most 1.5× both retained
material triangles and submitted triangles at each of nine headings. It covers
all three families in both states on five ordinary footprints, a tiny site and
a 64-corner stadium. The ground canvas and unrelated actors are excluded from
both mesh counts; ground geometry is unchanged. Keep this budget gate alongside
actual-camera WebGL/Canvas captures when refining castle appearance.
For subsequent fixed-budget refinement, freeze the current source modules and
run `--baseline-dir <snapshot>/src --max-ratio 1`; `--headings` accepts a
comma-separated continuous-camera sampling set, such as every five degrees.
`--current-dir` audits a frozen candidate while other work continues. Capture
tools support matching `SOURCE_DIR` and `ASSET_DIR` snapshots and record their
hashes. Clean architectural captures hide the gameplay lightmap and actors;
also inspect ordinary lit captures before accepting material changes.
`tools/castle-family-study.cjs` also supports the opt-in `concept_rectangle`
footprint and `MAP_ZOOM=0.8` for an unobscured concept comparison. These change
footprint proportions and zoom, not the game's projection. `ROTATION_STEP=1`
adds a numerical full-turn sweep of retained geometry, projected coordinates
and stable in-bounds UVs. Reports distinguish this check from visual evidence
and record coplanar masonry phase discontinuities and material scale ranges;
passing numerical checks alone does not establish concept fidelity.

Castle tower records retain gameplay, ownership, range and collision, but never
draw legacy tower sprites, even when generated art is unavailable. Outdoor flags
require a generated crown and retain the claim-state rules; indoor castles hide
them. The shared tower sprite source remains only for standalone house turrets
and UI artwork. Temple zones and house-role turrets keep their own renderers.
Geometry hit testing includes projecting outdoor tower faces.

## Building sprite artwork

Active road hives use their `Hives.KINDS` sprite and frame in every building
mode. The mushroom house is frame 0 (96×96) of the existing Fae Mushroom Grove
`tile-B-01.png`, copied unchanged to `assets/Objects/Hives/mushroom-grove.png`.
Five more 96×96 frames depict a rooted tree nursery, a glowing brick kiln, a stone
crypt, a goblin tent behind sharpened stakes and a dilapidated tollhouse with a
cashbox. `tools/art/export_road_hives.py` records the source tilesets and crops.
Hives stand on the footprint's centre and counterrotate with the standing sprite
layer. The building overlay draws the underlying house's footprint beneath the
colony as the flat wreck floor (no rubble mesh), so every footprint cell is
visible and taps the hive through `building-zone`. The sign shows current and maximum HP. Hits show a damage number and the
monster health bar above the sprite's crown. At zero HP the ordinary wreck
replaces the occupied building, its sign and its bar.

Restoration choices, Home's icon and map sprite fallbacks use the original
role textures through `Render.houseTextureKey` and `Render.houseTextureFrame`.
Plain houses use the `house` front frame; shops and other roles use their
original `house_<role>` images. Wizard towers and turrets retain their shrine
and tower frames. Turrets always use the intact bastion tower, with matching
castle ramparts following their building footprint; this visual treatment does
not change their house ownership or gameplay tier. Unclaimed forts use their
baked weathered artwork. Blacksmiths use grey stone block walls and charcoal
slate roofs, distinct from the standard house’s warm plaster and clay tiles.

Procedural buildings remain the default on the map. `?buildingArt=legacy`
selects the original sprites instead. Both modes use the original artwork
for dialog icons and sprite fallbacks.

The selected native 16px cylindrical barrel scales to `1.1 × 1.1`.
Long grass uses `1.16 × 0.9`; trunk chests use
`1.6 × 0.8 × 0.9`, and supply crates use `0.8 × 1.1`. Chests have trimmed bounds for every tier to keep their art centered.

Spooky Woods shrine snags use `selected_dead_tree.png`, an unmodified 64×64
crop at (384,16) from Rogue Adventure `RA_Jungle.png`. The source manifest sits
beside the image. `_objectArt: "dead_tree"` selects frame 0 before optional
ArtTrials routing; trimmed bounds seat the roots and the scale matches the
existing mature tree width. On the surface the Rogue object module draws
snags as `rogue_tree_dead` at three quarters of the living-tree stage scale,
since a bare crown at full scale read oversized. Ordinary grove trees keep
their existing art.

Permanent rear-lot bedrock uses the same flat cold-slate surface as ordinary rock:
`RA_Ground_Tiles.png`, crop `(352,208,16,16)`, selected-terrain frame 35
(`G09-cold`). It stays level with adjacent ground, without the legacy frame 7
cliff faces. Terrain 32 retains its movement and spawn collision and bakes one
nearest-neighbour texture at startup, with no mineral sprite, loot, animation
or runtime pixel readback.

### Dense grass blades

Harvestable wild longgrass (excluding reeds) uses retained upright textured
blades in `Render.drawGrassPrisms`. `WallMaterials.GRASS` owns the approved
11.9px height, 5.6px width and 4.2px spacing. Absolute world coordinates choose
independent -1/0/+1px X offsets, with ownership assigned after the offset so
adjacent cells have neither missing nor duplicate blades. Roots remain at Z=0;
individual blades sort among actors and props. The planes face the camera at
all headings without moving their roots.

A shared 16×16 texture is created once: green soft-chisel surface blades and
pink rounded original blades for the Underdark biome. Both gradually darken
45% toward the root. No pixel readback or per-blade texture creation occurs
when cells rebuild; movement within a cell reuses the retained geometry.
Grass crops the lower half of the normally grounded player so blade gaps cannot
expose the legs. Other submerged terrain and basin behavior is separate.
Harvesting, hidden finds and reed presentation remain unchanged.

- Stacked native terrain is unconditional, including for old `terrainLayers`
  URLs. It draws one complete local material plus up to three source-mask
  overlays in stable priority order, with water last. The reusable sprite pool
  preserves per-cell ordering; Canvas folds the sprites into its viewport cache.
  No material-permutation atlas or colour-blur fallback remains.

Underground floor transitions remain separate from the surface stack.
`FloorWallMaterials.groundTexture` selects a complete tile by depth and role
(ground, route, accent, pad or sewer channel). Role changes do not sample four
neighbouring materials. Cave wall crowns and faces use their own neighbour-mask
atlas and retained geometry.


### Approved roadside art

`assets/StreetDecorations/sources.json` records reviewed tileset crops and every
suggested route. The conifer uses a custom Rogue-style redraw from
`assets/Objects/Approved/conifer_tree.png`, with clustered olive foliage and
warm exposed roots; its source is the native export rather than the former
Sunnyside crop. The standard pine sheet shares that foliage treatment across
its seedling, young and mature frames. `tools/build_street_decoration_art.py` exports exact pixels and
`STREET_DECORATION_ART` bounds. `_streetArt` changes presentation without changing
pickup, container, mining or hazard behavior. Ground slicks, loose planks and
fragments remain ground decals. Pottery stacks use the shared terracotta ground
shards; ordinary pots retain their colour-matched shared shards.
Young fern uses a 14-pixel visible width on the map.
Mossy, conifer, bare and lavender tree families use the same silhouette at three
growth sizes; the conifer's mature map width (30 px, the tool's `widths`) matches
a mature pine's, since at 44 it stood half again taller than every tree beside it; bare trees share one family across burned, thorny and haunted routes.
The small grass-clump variant retains the longgrass 3D blade material and root
placement, with one third of blades and 65% blade dimensions. It stays harvestable
longgrass. The hedged lane adds white flowers but no grass clumps or trees. Detected trees
in its three-cell roadside influence use the rounded mossy-tree look. Mushroom imports use a muted warm tint to fit the existing caps.

Road experience briefs live in `design/road-experiences/`.
`tools/preview_road_experiences.py` pairs the briefs in
`tools/road-experience-*.json` with shipped story paintings and current 20 × 7
captures from `tools/capture_road_variant_views.cjs`. Regenerate the variant
dashboard before capturing, then rebuild the gallery. Each brief describes the
intended feeling with three adjectives, art cues and existing player actions.
Review comments supply requested changes; the briefs contain no unsolicited
mechanic proposals. These briefs do not change runtime behavior.
