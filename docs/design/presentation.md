# Dialogs, feedback and teaching

Detail doc for dialogs, story delivery, statuses shown to the player, and
teaching copy. The root `CLAUDE.md` owns the overview; read this before
changing dialogue, story panels, books, toasts or status presentation.

## Map scale and selection

Follow the [overworld scale direction](../art/art-direction-brief.md#overworld-scale-and-interaction).
Ordinary map targets use approximately 7m cells and touch selection. GPS reach
and availability should tolerate drift; selecting a small prop must not require
standing at its exact real-world position. Enlarge useful silhouettes or group
related furnishings where that makes the overworld clearer. Source texture
pixels and decorative details do not define additional tap cells.

## Dialogs, feedback and teaching

- Crossing a standing surface building footprint holds the player until the GPS
  or steering target is at least two metres beyond the wall, measured perpendicular
  to its edge. A brief wind-up then shows “SMASH!” through the regular map-note
  helper, without cracks or dust. Wrecks can be crossed without a pause or smash
  text. Buildings remain passable and undamaged. Reversing away cancels the
  wind-up; a short per-edge cooldown prevents jitter from repeatedly stopping
  travel. Existing house-entry text remains unchanged.

- One note follows the player's head: a work wheel's verb (`WORK_ACTION_LABELS`,
  "chopping...") and, on an empty bar, "fainted" (`PLAYER_DOWNED_LABEL`) for as
  long as `Combat.playerDowned` holds. The downed note outranks the wheel (which
  collapse cancels) and clears the frame the player stands up. Test:
  `work_action_label`.

- Repairing any tier-9 wreck needs no tool: its offer quotes the stone and the
  energy (`_repairEnergyCost`). It always
  repairs into a plain House first (`Repair this house?`), and invites a move
  in when Home can move. Further specialization (`Houses.UPGRADE_TREE`) and rank
  ups live on every restored building's **Upgrade** tab (`_buildingTabs` /
  `presentBuildingUpgrade`), with `renovation_permit` acting as a free-upgrade
  toggle on that tab.

- Restoring a wreck runs a three-second (Wood hammer; the tier scales it) work sequence before charging materials:
  the player's sprite scurries around all four footprint sides and swings a
  pixel hammer. The body/GPS and interaction origin stay put while movement
  and taps are held. Completion revalidates the choice and inventory, saves
  the restoration, then reveals the building with timber and green sparks
  and its Restored card. Scene shutdown, depth changes or being downed cancel
  the work without charging materials, and the energy paid up front comes back
  except on a collapse; effects and listeners are removed on every exit.

- A quest castle starts as a large house wreck. Its Restore offer costs 9 stone;
  the same three-second work sequence rechecks stock before charging and saves
  restoration by castle footprint. Restoration opens the existing quest, whose
  completion unlocks the castle's daily tax (coins flown to the player) and the
  castellan's twelve-hour feast. Already
  claimed castles keep their service. One claimed castle in three
  (`CastleStyles.hiresMercenaries`, a hash of the castle key above its style
  and quest bits; `Houses.castleHiresMercenaries` adds the claim) offers a guard
  for hire instead of the feast: the tap pays the tax, then opens the hire,
  with no feast and no feast timer. It is the wagon's hire (`Macros.offerMercenary`: the
  `Companions.KINDS.mercenary` price, contract and refusals), worded by the
  castle row's `mercenary` copy, with no ledger beyond the live contract. Citadels retain their enemy building and
  guard battle; active Hives retain their enemy building until defeated. Forts
  use the house wreck display and keep their wood unlock, capped at 12 wood.
  The first unlocked fort takes deliveries for households. Its hall carries
  a parcel sign. Subsequent forts carry dice and offer slots.

- Fifteen percent of ordinary house wrecks carry a deterministic shine offer,
  keyed by the house identity. Fort and castle wrecks never receive these offers. The three
  offers have equal probability: Discount Build halves material costs, rounded
  down; Blessed Site gives 33% cheaper rerolls, +50% house luxury or +50% turret
  damage; Private Contract pays $50 once when the site is restored. Home, active
  Hives and Citadels have no construction offer. House restore screens say the
  wreck shines and show the offer; the Restored! card calls the building shiny
  and states what the site delivered (the row's `done` copy). Completed Blessed
  Sites keep their glow. `save.wreckOffers` records
  completion cleanly; bonuses survive reloads and
  contracts cannot be collected twice. Reroll prices round up to whole coins,
  with the existing one-coin minimum.

- DOM inventory, shop, toast and gear icons share `assets/Icons/dom-atlas.png`.
  `renderItemIcon` and `gearIconHTML` retain the original sheet/frame selection,
  adding the atlas offset; baked `ITEM_DATA_URLS` still take priority. The atlas
  uses a content-hashed URL, and delayed prewarming fetches it once rather than
  every gear tier separately. A new unpacked sheet falls back to its original
  URL until regeneration. Phaser world textures keep their existing sources.
  After changing item/gear art or catalogs, run
  `node tools/build-dom-icon-atlas.cjs` (Python 3 + Pillow), then the normal
  cache-bust generator. `node tools/build-dom-icon-atlas.cjs --check` checks
  pixel-for-pixel source parity; `node test/dom-icon-atlas.cjs` verifies every
  catalogued item and gear tier's CSS frame at multiple display sizes.

- Large item and gear portraits use 96×96 cells in the five 8×8 atlases under
  `assets/Icons/DialogItems/`, selected by `DialogItemArt` before old icon bakes.
  Their muted painterly pixel treatment follows the approved sundries story
  panel, with a black background and recognizable object forms. The source
  masters retain their resolution; `python3 tools/build_dialog_item_art.py`
  exports each cell independently with Lanczos filtering and rebuilds the
  content-hashed registry and manifest. Compact icons and map sprites keep
  their original art. Variant colours and item badges still identify composed
  items when their underlying portrait is shared. Loot reward cards default to
  96px portraits; tapping an item for its description shows its portrait at
  96px above the item details. An item with no painted portrait yet (a new
  catch, a fresh item) never shows a blank: `renderItemIcon` and
  `gearIconHTML` scale its 16px inventory icon to the slot, pixel-sharp, until
  a portrait is painted into the masters.

- Shop recipes use compact rows, selector spacing and a shared ingredient/count
  heading so shortfalls and receipts fit with the actions as artwork contracts.
  Themed item and relic offer builders return the shared quote for shelves and
  individual dialogs. Acceptance rechecks funds and capacity or gear upgrades,
  and returns purchase success; shelves replace a slot only on that success.
  Shop and relic shelves trim 40px from the shared painting height through
  `artTrimPx`, retaining its minimum so the item rows and secondary actions fit.

- Rewards converted to coins show only the coin reward in dialogs and toasts,
  without naming the replaced item or explaining the conversion.

- All game text uses the system sans stack in `--font-ui` (`index.html`) and
  its canvas counterpart `FONT_UI_STACK` (`src/util.js`): `-apple-system`,
  `BlinkMacSystemFont`, `"Segoe UI"`, `Roboto`, `"Noto Sans"`, `Ubuntu`, `Cantarell`,
  `system-ui`, `Tahoma`, `"Liberation Sans"`, `Arial`, `sans-serif`, in that order.
  Use `var(--font-ui)` for DOM text and `phaserFontUI()` / `FONT_UI_STACK` for Phaser
  text, including books, speaker names, compass letters and decorative glyphs.
  Do not add serif or monospace overrides. Numeric counters use tabular figures.
  Never hand Phaser a `font:` shorthand string with this stack: Phaser cuts the
  family at its first comma, the canvas rejects the broken shorthand and draws
  the text at its own 10px regular, so the size in the string never shows.
  Toast tiers (`TOAST_TIER`) all set bold 10px for that reason.

- Reward acknowledgments and safety reminders use an explicit OK button;
  tapping the body or backdrop does not dismiss them. Dragon Spirit messages
  and confirmations use the NPC portrait layout with a dedicated transparent,
  80×80 pixel-art Dragon Spirit head-and-neck portrait (`assets/portraits/dragon_spirit.png`).
  Dialog panels and book readers use black backgrounds with light text.
  Short informational help and NPC conversations use floating black speech
  bubbles with the participant's portrait. They point to the HUD control or
  speaking character: below sources in the top half of the viewport, above
  sources in the bottom half. NPC anchors follow heading, zoom and viewport size.
  Got it dismisses immediately; after two seconds, a tap anywhere dismisses
  informational bubbles without passing the tap to the world. Explicit choices
  still require a response. The main menu, shops, story paintings and book list
  retain their mechanical panels.
  Mechanical panels and the opening story sheet leave a 3.125% top gap,
  one quarter of their former 12.5% gap. The shared `--panel-top-gap` owns
  that spacing; long recipe and book catalogs keep their vertical scrolling.
  The original tall spirit painting remains available for scene art.
  Energy, distance and memories HUD help use this Spirit portrait and speech bubble.
  Energy briefly explains refills and capacity; distance reports true restored
  roads and the next treasure threshold, with scenic bonuses kept separate.
  Dragon Spirit and NPC bubbles place the portrait beside the speaker name.
  Dialogue headers join name and role with a comma ("Tilly, Wanderer").
  Spoken copy and response controls sit below that header inside the bubble.
  The first earned green coin opens its own `coin_first` scene painting before
  revealing the money readout; its raised star matches the compact currency icon.
  Digging an X opens a treasure acknowledgment headed “X marks the spot” with
  its own `treasure_dig` painting. The find is claimed and its single reward paid
  before the card appears; OK acknowledges the reward without granting it again.
  Great X marks and underground finds keep their existing reward pools and bonuses.
  Container paintings follow the visible container, not the reward: crates use
  `treasure_crate`, barrels use `treasure_barrel`, clay pots use `treasure_pot`,
  and ordinary chests use
  `chest_t1` through `chest_t7` for their source tier. Only a glow inside hints at the contents; the reward card
  names the actual find as “Item name × quantity”, with its tier badge on the
  next line. When the find has a description (`Rewards.desc`: the item's
  `ITEM_EFFECTS` line or the gear blurb) the card splits: the find on the left,
  the description on the right. A small container (`isSmallContainer` in
  `interactables.js`: barrels, clay pots and the crate-look box) shows the
  card only when the item is not currently carried; an already-carried item
  uses the small viewport loot toast. Check ownership before granting the
  reward, not the discovery history. A chest with a line of its own (the
  trail's end, the portal stone) keeps the card, since a toast carries no
  line. A toast has nothing to dismiss, so `Rewards.present` fires the
  caller's `onDismiss` at once in toast mode: a deferred Book read is released
  by whichever presentation runs. Bag-full take/leave choices still appear.
  Empty pots and barrels retain their brief smash feedback; their coins use a toast.
- An item or gear name in a shop, trader or smithy dialog is tappable
  (`Rewards.tapHTML` / `Rewards.itemTapHTML`, dotted underline). A tap has the
  Dragon Spirit say the same `Rewards.desc` line in a speech bubble pointing at
  the name (`_itemDescTap` in `modal_shell.js`, installed on every dialog;
  `showMessageModal({ keepOffer })` leaves the shop open beneath). When the
  dialog already prints that line, as a shop shelf row or forge blurb does, the
  tap lights that line up instead of repeating it.

- The compass header aligns menu, a memories/books window and compact distance meter
  capped at 84 pixels wide beside a 72-pixel energy dial at the top right. The menu is
  46 pixels tall. A small label above it shows the active save’s chosen difficulty. A 26-pixel coin with a cast shadow and its
  white inline count sit at the far right, with a seven-pixel gap below the energy dial. The tutorial
  sits at the top of the screen as a compact Dragon Spirit portrait and speech
  bubble, with the normal gold primary “Got it” action beside its copy. Header
  controls sit below active guidance; short screens keep the banner at the top
  instead of moving it into the map. Watering has its own step after planting. Equal responsive
  gaps separate all four top widgets, with matching 8-pixel outer margins. The simulated-GPS control sits 20 CSS pixels above its
  ordinary stick baseline. The carving stays visible beneath navigation, with a
  darker graphite recess behind the inventory and a soft outer-edge fade.
  The energy dial shows current / maximum energy centred in its bottom half,
  below the needle, and uses the shared silver texture with contrasting warm grey reflection bands;
  close-contact socket shadows and compact recessed category glyphs seat the controls in
  the chassis. Neutral pewter faces and rims match the carved background while
  controls retain brighter text and icons. The fade excludes
  the circular map aperture. The compass rim is a fine gold celestial inlay: a shallow, flourished north
  triangle, larger embossed cardinal letters with brighter fittings and dark drop shadows, small gold beads at the four
  45-degree diagonals, and eight engraved intermediate 22.5-degree marks
  contained in the band. The rim follows compass heading while all four
  letters counterrotate to stay upright. `assets/ui/compass/gold-rim.svg`
  owns the band and engravings; transparent `gold-fittings.png` sprites supply
  sculpted metal ornaments with broad raised edges and curled flourishes.
  E/S/W letters are 1 pt smaller than their original scale; north retains its larger type. The gold overlay
  sits outside the silver chassis dimming and uses the controls' brightness,
  with warmer saturation to match their gold. Its letter seats match the HUD CSS.

- The four opening panes show the compass discovery, dragon-war dream,
  bed amid the rubble, then the ruined street. They open at `DOMContentLoaded`,
  after the classic script chain parses, so every pane's button answers taps
  at once; the loading view covers the parse. Resetting or starting a new game
  replays the panes. The mode picker waits for the last pane or **Skip intro**,
  even when location permission carries over from the previous game.
  Discovery and the street each
  dissolve between two aligned paintings after a brief hold. The dream uses
  four aligned portrait paintings under one camera. They dissolve once in
  sequence during the 16-second push toward the dragon's eye. Each successive
  frame has a tighter crop; the fourth holds after the camera stops, avoiding
  a pullback to the first frame. Dragons, flames and smoke move between
  frames; painted darkness fades irregularly from below, lingering less over
  bright fire. A soft stationary lower gradient keeps the copy edge dark.
  Awakening starts close on Hood in bed. As Hood lifts their head, the camera
  pulls back to reveal the shattered walls and roof timbers around the bed.
  The street's second painting shows Hood farther along the road; it must remain
  distinct from the first painting so the final dissolve has visible movement.
  Discovery and the dream are borderless fullscreen panels. Awakening and the
  ruined street use the living-silver compass story sheet, with readable copy
  below the art and immediately available advance buttons. Reduced-motion
  mode shows a still painting, with the awake pose and full wreckage visible.

- The living-silver chassis uses the approved neutral-silver mechanical bearing
  artwork (`assets/ui/compass/compass-bearing.webp`) in `css/compass_hud.css`.
  The background is width-fitted at a -15px vertical offset; the live map,
  aperture masks, and gold compass rim shift up 5 CSS pixels together.
  Radial brackets support the main circle, with engraved scales behind both
  the upper instruments and joystick. Legacy endcaps and their baked shine
  are hidden on the live chassis; dialog and opening art retain their own rails.
  Layout publishes CSS-pixel `--compass-map-top` and `--compass-map-size`;
  modal sheets use game-pixel `--map-top`. Existing controls retain their
  listeners beneath analog energy, shared books/memories display, true-north needle
  and closed module shutters. `tools/compass-hud-harness.html` previews active
  and closed states against a frozen sandbox. Opening wake/street sheets use
  an inert face made from the same slices before the game scene exists.
  The approved consolidated reference uses odometer wheels above two separate
  knowledge readouts, with gold controls and neutral silver passive surfaces.
  The current compact layout joins those readouts into one glass window with
  smaller icons/numerals and an unused-memory badge on the star. Each half
  retains its own tap action, accessible name, and independent dormant shutter.
  `css/compass_inventory.css` seats eight square keys with small stamped-in category symbols on
  plungers above a shared rail. Category page one has Seeds, Produce, Pets,
  Relics, Magic and Supplies, then a spacer and Next at the right edge. Page
  two has Previous at the left edge, Furniture, Armour and Ores, then four
  inert spacers. Navigation uses ordinary silver keys; only the selected
  category and detent glow gold. Category paging is scene-local and leaves
  the selected category, held stack and five-item page unchanged. Selecting
  a category, boot settlement, a new-stack pickup and first acquisition of an
  armour slot reveal its category page.
  Mirrorable furniture exposes a contextual Flip control; held orientation is
  transient and resets when the selected item changes. Small
  square item controls share one dark-glass window fitted to five slots and their
  gaps; the window stays snug when sort or paging controls are absent. It retains a physical sort lever,
  a mechanical pager rocker with broad upper/lower touch faces around an ivory count
  window, and an integrated name/action plate. The upper face selects the previous
  page; the lower face selects the next page. The description plate
  appears only for a selected item or piece of gear; empty categories show no plate.
  Its title and ✦ effect line are each one ellipsised line, so the whole plate,
  title included, is one tap target that opens the full description in a message
  dialog through `_openSelectedDescription` (the sole opener; `_effectLineEl`
  records the dialog and opts the plate into pointer events). For a weapon or
  a piece of armour that dialog, and the shop's gear offer, carry the piece's
  stat sheet under the sentence (`Combat.gearStats`: damage a blow or a shot,
  range, armour, and attack speed only as a modifier on the base beat when it
  differs, e.g. `0.5× (1× mounted)`), each figure read off the function the
  fight runs on, with the player's calling but no transient buff. The plate is
  inert when the selection has no description, so taps there still reach the
  map, and a plate tap is swallowed like a HUD button's, never reaching the map
  or the item action. Enter/Space open it from the keyboard (role button, tabIndex
  0), as other HUD controls do. Contextual actions
  retain their existing semantics. The dormant inventory cover occupies the lower
  inventory window until the first item activates it; it has no close control.
  Inactive-module Spirit dialogs explain how to power up that specific module;
  distance uses the shared 200-metre threshold, and spirit walking remains opt-in.
  Reference atlas crops live alongside their provenance in `assets/ui/compass/`.
  Engravings retain their aspect ratio rather than stretching to viewport height.
  Body-level loading, opening-story, help, and location dialogs use the shared
  phone gutters, including their backdrops; they never span desktop margins.
  Copyable diagnostics and load profiles also live on body, above the compass
  and dialogs, with sticky Copy/Dismiss controls above the scrolling report.
  The dragon header reserves its full 750:220 aspect ratio at the phone-panel width;
  its chrome stays above scene paintings and loading mosaics without cropping the head.
  Sheets have no duplicate metal side rails or border: the outer compass housing
  supplies that frame. Painted sheets mask the dragon rail along its lower silver silhouette so
  the image fills the space beneath the ornament without its dark backing; scene artwork scales uniformly within a bounded crop. Painted sheets reserve a separate
  content area below the image for useful category headings; painted stories omit
  the generic “Story” label.
  The modal gate publishes the final sheet edge in viewport pixels so silver
  shoulders remain visible above scaled sheets without covering their controls.
  It clips the header readouts at that edge too; story sheets rise above the
  coin indicator, using its measured position across phone and desktop scaling.
  Dismissible sheets expose a fixed close control using the same cancellation
  callback and input arming as their backdrop. Every offer dialog, a repeat
  counter included, is dismissible: × or a tap outside the panel leaves it.
  Offer dialogs close through
  `closeModal(reason)`: leaving or an enemy hit releases deferred book reads
  after removal, while acceptance and tab transitions retain pending work.
  Required acknowledgments omit
  it. The menu actuator remains visible and depressed while its sheet is open.
  Gold zoom plungers sit just below the map window in a silver rack; the gold
  direction lock occupies the upper-left corner of the compass. These controls
  live outside Phaser’s scaled wrapper and yield to modal sheets. The lock
  depresses while engaged. Unselected inventory items have no individual border;
  the selected item retains its gold outline. Empty inventory cells are disabled
  and never highlighted or counted as another page. Tap a selected stack again
  to put it away. `Inventory.add` and `Inventory.remove` preserve the selected
  stack through array compaction; consuming that stack clears the hand.
  The energy dial has one lightning-bolt needle for current energy, equal
  red/yellow/green thirds, and a maximum-energy numeral on the right.
  Dormant inscriptions use invented geometric glyphs at a shared size; their
  accessible names and Spirit explanations still identify the module in English.

- Compass shine is disabled in the live HUD: its script and stylesheet are not
  loaded, so it installs no reflection layers, animation loop, or tilt listeners.
  The baked emission assets and `CompassShine` implementation remain available
  for the development prototype.
- Two short notes sit low in the round map. "no compass — tap the map"
  shows until a heading arrives. "compass unsure: wave in a figure 8"
  shows at most once per session, only after iPhone compass accuracy has been
  unknown or worse than 30° for 10 s while GPS has a fix; Safari never shows
  the iPhone's own calibration screen to a page. Unknown accuracy is routine
  indoors, where waving does not help, so no fix means no note. It clears on
  good accuracy or after 15 s (`HeadingUp.calibrateHint` owns the numbers),
  and replaces the no-compass note while it shows.

- Starter guidance is a floating Dragon Spirit portrait with a compact, pale
  speech bubble at the top of the screen. It stays hidden until the opening story,
  safety card and how-to card have cleared and the first map tile is up, then
  waits five more seconds; a save still on step 1 first hears Tori's
  two-line hello (`STARTER_INTRO`, once per save). Each step gives one spoken instruction;
  completion briefly acknowledges it in the same bubble. The portrait and bubble
  sit above the map, and a gold primary “Got it” button (at least 66×44px)
  acknowledges the current instruction; repairing the player's Home ends guidance. Only that button intercepts taps. Modal dialogs hide it, reduced-motion preferences
  stop its float, and the menu can restore dismissed guidance. Tutorial steps
  grant no bonus coins; ordinary loot and sales retain their own rewards.

- The money area stays blank until an earned coin queues its first-coin story.
  Starting funds do not unlock it. The story waits behind other interactions;
  successful presentation records `storySeen['coin:first']` and reveals the coin
  and count permanently, including after spending or reloading. A pending
  introduction survives spending and reloads; older saves unlock on their next
  earned coin. Coins earned lift the chip: the count rolls up from the old
  balance to the new and the chip hops once with a brighter glint
  (`CompassHUD.moneyGain`, read each frame through `coinRoll` by `updateHUD`);
  the first paint and a spend paint flat. Reduced motion keeps the roll and
  skips the hop.

- Living-silver compass circuits persist their active state in `save.compassModules`. Inventory activates on the first item
  or gear, books on the first book obtained, memories on the first discovery/memory.
  Spending cannot close an activated circuit. Distance activates after 200 m of
  accepted movement; joystick activation requires **Enable spirit walking** in
  its spirit dialog. Closed controls explain low power. Activation gives the
  control a bright, steady turquoise glow for five seconds, without opening a dialog
  or waiting for the story lane. Tapping an awakened control uses it immediately,
  without a Dragon Spirit activation bubble. Old unread introductions are discarded.
  Existing ownership seeds circuits quietly when upgrading an older save.

- The inventory pet menu's **View info** opens an individual pet card with a
  128px portrait, description, current/max HP and damage per hit. Stats use
  `Combat.maxHp`, `Combat.petBlow` and `Pets.stats`, including accessories and
  individual bonuses. Converted enemies use their main sprite as the portrait.
  Successful catches open this card immediately with **Close**; the first-pet
  story stays queued until the card closes. Inventory cards use **Back**.
  Feeding PetNip from this menu or directly on the map opens the standard
  `talk` speech dialog with a pleased response and the permanent max-HP gain.
  It shows the pet's 128px portrait, or a 128px main sprite for converted enemies.

- Character portraits use `CharacterPortraits` and transparent 80×80 cells
  from the generated 4×4 sheets (320×320 atlases) in `assets/portraits/`.
  NPC identity follows `SpriteLayout.npcSheet` for each role and culture; Tilly has a housed variant.
  Dialogue passes `portrait` to the modal shell. Panel dialogs keep the face
  and shoulders at 128px above text that scrolls when necessary; speech
  bubbles (`talk`, `spirit`) draw the cell 1:1 at `CharacterPortraits.CELL_PX`
  (80px) beside the speaker name. Both use pixelated scaling for chunky
  pixels. Portraits have no background plate or rounded clipping.
  A neighbour speaking opens on the `talk` kind (`NPC.speech`): the header is
  the speaker's name beside a 💬 chat bubble, the title line is their role —
  never the generic `note` scroll.
  Scene paintings continue to use `art` and the full scene layout. The
  white-haired newcomer’s first conversation uses `story_ayo_arrival`; later
  conversations use her portrait, without revealing her name or identity.

- Interrupted startup script downloads show a recovery screen and retry the
  whole page at most twice per tab, preserving script order and saved progress.
  Offline startup waits for connectivity; exhausted retries offer **Try again**.
  Asset progress updates end when initial preload completes; later deferred
  artwork must not overwrite the map-loading caption or reset its watchdog.
  Successful map startup resets this budget. Runtime exceptions remain visible
  as diagnostics and do not trigger automatic reloads. Versioned scripts only
  fall back to an exact cached version, never an older incompatible module. Linked local stylesheets use the same
  content-hashed URLs and worker generation as scripts, and are installed in
  the offline resource cache; CSS-only changes invalidate the shell too. Local game servers must also
  serve the checkout’s root `sw.js` as JavaScript; mounting only `index.html`
  and asset directories leaves persistent caching disabled.
  Rogue artwork uses the normal offline-cache policy on local and deployed
  games. Retired art-profile URL parameters neither choose another renderer
  nor unregister its service worker.
  `node test/load-performance-browser.cjs [base URL]` checks cold/warm chapel
  startup, worker control, and offline cached art. Network-panel entries include
  cached resources; compare transferred bytes and time to playable as well as count.

- Sandbox `skipStory=true` holds automatic story ceremonies and their badge as
  well as skipping the opening story. Explicit interactions remain available;
  the override does not consume story progress.

- Each newly tasted food earns an illustrated “A first taste” story, including
  the Wayfarer's Pairy gift. Every event shares `food_first_taste`: Hood enjoying
  an unidentified glowing dish, without the specific food's name or icon. The
  panel states that food's permanent energy-cap increase. Food effects apply
  immediately; the story waits through busy dialogs and the story hold, survives
  reload, and leaves `firstTastesPending` only when dismissed. Repeat meals keep
  their ordinary effect toast and earn no new story; existing eaten foods are
  not replayed on older saves.

- Dungeon arrival splashes select their story ID through
  `WorldGen.floorProfile(depth).arrivalStory`; presentation owns the copy and
  art, while the existing story ledger owns one-time delivery.

- A story dialog pauses the fight: while one is open (`_storyDialogOpen` —
  kinds `story`, `note`, `talk`, `memory`, `spirit`, and the `#story` / `#howto` overlays) the
  player takes no damage (`Conditions.setDialogShield`, read through
  `damageImmune`), hostiles hold still, and the player's body stops following
  its movement target. GPS fixes still arrive; following resumes after dismissal.
  Opening any modal releases the held movement stick so a hidden pointer cannot
  keep steering. Shops, trades and other dialogs
  do not pause; a foe's blow still closes a shop.
  Message dismissal refreshes this shield from the remaining dialogs before
  running its callback, so consequences such as fall damage apply after the
  story closes while potion immunity remains effective.
- Fall stories use dedicated art: `fall_cave_in` when the floor opens under
  the player, and `fall_open_pit` when entering an existing hole, including a
  previously opened cave-in. Environment falls capture that distinction before
  loading and show the story only after a successful landing. Acknowledgement
  releases the fall lock without repeating the transition. Existing cave-hole
  falls retain their damage and transition on dismissal.
- The revival storyboard (`_reviveStoryboard`) tells of being carried home,
  so it plays only when the GPS fix is near Home too (`_gpsNearHome`,
  `HomeArea.NEAR_M`), not just a body stick-walked into Home's ring; otherwise
  it stays unmarked for the next revival.
- The normal third road card rolls 20% boots, 20% gear or a unique relic,
  and 60% magic. Both equipment branches share a cap of one tier per 10,000
  cumulative banked road metres, up to T7. Before T1, both shares become magic;
  owned boots at the cap also redirect their share to magic. The general gear
  pool includes boots and uses normal duplicate cash-outs.
- The third road reward offers a wooden pick in the magic/equipment card slot
  when the player has no pick. Owning any pick tier keeps the normal roll;
  cash and seed/supply choices remain, and only the selected card is granted.
- At 2, 5, 10, 20, 40, 100 and 200 km of banked road progress, choose one
  of three distinct relics at T1 through T7 respectively. These exact-distance
  milestones move the next ordinary reward earlier rather than adding a payout.
  The saved metre ladder stays unchanged; the HUD and street toast follow the
  adjusted reward distances. Existing saves between a moved milestone and its
  old rung receive that unpaid reward once when they next bank distance.
  Runner goals and scenic bonuses still affect
  ordinary progress; milestone distances are the same for every class.
  Offers prefer equipment upgrades at the promised tier. When fewer than three
  slots can improve, remaining slots use the normal duplicate coin conversion;
  better equipment is never downgraded. Only the selected offer is granted.
  The Wood Serpent Idol (the first rung of the serpent ladder) is the fifth
  ordinary rung's prize (3 km before class bonuses), still offered alone so
  access to its boss cannot be declined.

- Feedback is visual; there is no vibration setting or device vibration.
- `RoadSafety` owns the location warning. Standing on a majority-covered MD/LG
  road cell shows the dismissable road safety card once per UTC day through
  `safety:roadstand`, with the shared `safety_phone` painting and direct
  safety copy.
- Developer → Item cheats searches the full item catalog by name. Each tap
  grants one through the inventory path, preserving bag limits and saving it.
  Books are read after closing the picker. Switching teleport cities enables
  the GPS stick before reloading, including a switch back Home.
- Map review tile popups list all generated props, plants, creatures and lamp
  infrastructure occupying the clicked cell, including declared footprints and
  overlapping records, even with markers hidden. Each item shows its kind,
  source, variant and identity; creatures also show allegiance and combat stats.
  Ground details remain available underneath.
- Map review ground popups offer **Open in game**, opening a new tab at the
  clicked latitude/longitude with simulated GPS and its movement stick active.
  The explicit `fakeGps=1&lat=…&lon=…` link bypasses device GPS and home capture
  for that page; it does not overwrite the saved home or teleport preset.
  Review links also pass `skipIntro=true&skipStory=true&skipTutorial=true` to
  bypass the opening, location welcome, story prompts and tutorial for that session.
- Developer → Spawn enemies searches `Combat.enemyKinds()` by name. Each tap
  adds one ordinary enemy on loaded walkable ground near the view edge in
  the active depth. These debug spawns last for the session.

- Use **shrine** for daily activations and **idol** for boss-summoning items.
  Shrine names and visit copy use this distinction; existing internal IDs remain stable.
- Daily sites share `Macros.visitKindForObject` and `beginDailyVisit` / `dailyVisit`.
  Claim the UTC-day ledger only when the benefit is granted; cancellation must
  leave the visit available. Keep presentation, light and effects in the owning
  row. Ambient site light persists after a visit; the availability pulse does not.
  Successful visits show their story painting each time. `tools/idols.html`
  reads the same rows for the design sheet.
- Workshops and brewing share `_presentRecipePicker` for discovery,
  selection and capacity, above `_presentRecipeOffer` transactions.
  `HOME_RECIPES.station` assigns crafting recipes to restored Workshops.
  Workshop is available from the second restoration and uses the ordinary
  wreck restoration cost. Tapping it opens crafting directly; Home opens Sell, with an Upgrade tab
  (`_homeTabs`) beside it until the one-time second storey is built. There is
  no in-world upgrade button.
  The portable workbench is removed; loading old saves removes its inventory
  stacks and placed records. The starter-known Spear and all ingredient and
  discovery requirements are unchanged. Several known recipes open an icon
  grid; one known recipe opens its counter directly. A card's Back returns
  to the grid. Recheck the workshop's restored role before spending and
  reopen the same workshop and selected recipe after crafting.
  Scarecrows cost three Wood and one Wool; Barricades cost three Wood and
  one Copper; Trap Disarm Kits cost one Iron. `HOME_RECIPES` owns these costs.
  Each scroll recipe consumes one Blank Scroll and one common ingredient from
  `ITEMS.scrollIngredient` (Flint for Fireball, Bone for Fear). Prior successful
  use still teaches the recipe.
  Show each ingredient's
  held and required quantities, its shortfall in text, and a visible reason
  when Craft is disabled. Keep the chosen recipe after crafting and refresh
  counts and the existing receipt. Recipe selection never spends ingredients;
  acceptance still rechecks unlocks, bag room, and ingredients before spending.
- Curio Halls collect held items from `Macros.CURIO_COLLECTION`. Books read
  immediately on pickup, so they are neither accepted nor listed as missing.
  Retired donations do not count toward the current collection; previously
  earned milestone memories stay in the discovery ledger.
- The Book Club is a lending catalog shared across scholars. Keep total/free
  credit visible above the scrolling shelf, with every matching tome listed; All tomes and On loan filters
  support preparing spells and returning them. Each row shows its effect,
  credit cost, borrowed/owned counts, and an explicit unlock or affordability
  reason. Borrow and Return update the catalog in place with one receipt;
  no confirmation chain or auto-selection of a spell. Inventory labels mark
  borrowed quantities. Returns at any Book Club preserve spell cooldowns.
- Magic Shops have Shop / Brew tabs at every shop tier. Brew lists only learned
  recipes, using the same ingredient counts and picker as workshop crafting, plus a
  fixed coin fee. An empty list says "Once you find a potion, you can brew it here."
  Keep the selected recipe after brewing and recheck discovery, bag room,
  ingredients and coins before spending either resource.
- Dialog content and buttons appear immediately, without timed input blocking
  or delayed button reveals.
- Dialogs use `makeModalShell` with a kind, which supplies a default scene
  painting unless the caller supplies a character `portrait` or `art: false`.
  Generate paintings with `tools/gen_story_art.js`'s `scene()` composition:
  4:3, with a complete scene and no baked dark text area. Paintings fit the
  full width, anchored at the top without stretching. The image begins at the
  window top behind the fixed silver dragon rail; story scenes start below
  the rail's lower bar, so only its medallion tip and wing corners overlap them. Paintings keep their top
  edge and use at most half the available body height, independently of copy
  length. This leaves readable copy space on short phones without collapsing
  art as more text is added. Story crops preserve uniform image scaling.
  Opening panels three and four keep their authored 4:3 layout; the first
  two stay immersive. Art and loading mosaics share the same crop.
  Copy follows directly below, with comfortable side padding and the specific
  title offset down four pixels. Painted stories omit the generic “Story” label;
  useful shop/event categories sit with the copy below the image.
  Every dialog uses one vertically scrolling `.modal-copy` viewport, including
  books, speech, X-mark rewards, chests and wrecks. Text keeps its original size;
  there are no measured columns or Previous/Next overflow controls. Keyboard
  focus stays in the open dialog. Tab and Shift+Tab cycle through its controls
  and reveal actions below the fold. Build and crafting offers
  pin their price/action footer below the scrolling content. Selected build
  cards expose their pressed state to assistive technology. Named recipe
  selectors choose an offer without buying it. Narrative event sequences
  retain their authored steps; they are not overflow pages.
  The saved games ("Load game") and developer tools ("Developer") remain
  separate menu views with a Back row, their markup moved out of the hidden
  `#menu-pages` holder and home again. The underground depth tag sits below the menu button and stays visible
  while the menu is closed. Viewport changes refit the bounded art.
  Framed opening stories without titles keep their separate 14-pixel rail gap.
  `css/compass_panels.css` seats this same shell as a mechanical sheet that
  slides up from the compass and extends to the viewport floor without a
  bottom border. Open sheets shade the exposed map and upper HUD with a dark
  mask beneath the panel; the mask does not intercept input.
  Shop/trade, story/event and conversation kinds carry distinct
  category headings; controls retain simple gold faces. Safe-area padding and
  scrolling keep actions reachable. Reduced motion skips the slide. The
  `spirit` kind is the Dragon Spirit voice used by dormant module controls.
- The modal HUD gate also covers the isolated upper-temple scene. Its scene
  flag keeps inventory, movement pads and the objective hidden until shutdown,
  even when no DOM dialog is open; a reward dialog keeps the gate after exit.
  Shutdown reapplies the current camera scale to the paused surface before
  resuming it, so a viewport resize during a trial also fits the return map.
- Consumables may select a painting through `art`; timed buffs reuse it after
  use unless `used.art` overrides it. Dragon Powder uses `event_dragon_powder`
  only for the completed transformation. Lighting or relighting a Torch uses
  `torch_light`, a close-up of the flame catching.
- The opening nightmare uses four full-resolution paintings. The second and final paintings
  redraw closer crops of the entire scene; the third retains the second’s
  framing to keep the main head’s position and pose aligned. Runtime inverse zoom
  offsets are 1/1.5, 1/1.5 and 1/2.112 around Tiamat’s eye (59% across,
  21% down). These use measured head sizes rather than the nominal art crops:
  face-patch comparisons give adjacent scale ratios near 1.5, 1.0 and 1.408.
  Every outgoing and incoming image shares the same camera, preserving those
  scale offsets throughout each fade. Painted head motion and perspective
  still vary locally; the offsets match overall head scale, not every contour.
  The lower dark head breathes fire in the first painting; the main red head
  takes over in the second while the white dragon lifts its head.
  Tiamat stops breathing fire with her mouth half closed, retaining the
  second painting’s head position and side-facing pose in the third painting,
  then turns toward the viewer for her closed-mouth stare in the fourth;
  her head turns in place rather than growing independently. Peripheral
  dragons change their relative head heights and neck angles in every painting,
  with a distinct recoil and lean in the third. Flame and ice plumes reshape
  with those poses while smoke curls drift only slightly.
  One continuous camera zoom runs from 1.5× to 4.2× over 13.33 seconds,
  starting slowly, pushing in through the middle, then slowing throughout
  the final quarter (3.33 seconds) to settle on the final frame.
  Camera velocity stays continuous between segments.
  Its aim at 55.6% across and 16.9% down places the final frontal face at the
  exact horizontal and vertical center of the portrait frame, separately
  from the paintings’ crop registration. Starting closer lets the incoming
  painting cover the canvas as the first fade begins after 1.03 seconds.
  The equally spaced fades start at 6.444%, 39.444% and 72.444% and last
  2.37 seconds each, leaving a fade active for 53.33% of the sequence. The first two
  are linear; the final fade uses a steeper symmetric easing curve so the
  turn toward the viewer is more sudden while its midpoint stays on schedule.
  The opening animation delay is 166.67 milliseconds.
  A shared city plate from the first painting sits above the changing frames
  inside the same camera. Its skyline mask stays opaque over every building
  and feathers only the smoke above the roofs, preventing architectural drift.
  Dragon and flame motion remains in the exposed upper scene; smoke near the
  city changes only along the narrow feathered edge.
  The portrait canvas clips older frames to prevent spill into its letterbox.
  A stationary viewport mask softly fades its bottom 10% into the black backdrop,
  outside the camera so every frame and zoom level keeps the same soft edge.
  Hood’s wake painting pulls back from 3.25× to the full frame over eight seconds.
  The street’s distinct second painting shows Hood farther down the road.
  Reduced motion holds each scene still.
- Paired story paintings must use actual image references. Establish the
  introduction first, then edit that image for the completed action; preserve
  object designs, materials and booth identity. After-use panels zoom in on
  the transaction object (bed, book, gift, payment or equipment), with only
  cropped hands when needed. Keep faces and full booth views in introductions.
  Text-only style prompts are insufficient for continuity. Booth scenes use
  the introductions' painterly realism, subdued light and reserved expressions;
  avoid chibi proportions and celebratory smiles.
- Before memory 30, art and dialogue may foreshadow the survivor's past but
  must not reveal it. `MemoryStory` gates Act 2 on the first tower and nine
  lifetime memories; that tower is abandoned at 21. Its memory-30 reveal
  happens only at the second tower (restoration index 25 or later): both the
  wizard and survivor are dragons; the survivor was his Warmonger. Keep earlier
  scenes ambiguous; most paintings need no hint. Reuse existing art for this arc.
- Format every visible wait with `shortDuration`; UTC-day gates pair it with
  `msToNextUtcDay`. A timed gate needs a visible wait. A wait a CHARACTER
  SAYS uses `spokenDuration` ("a day"), the same ladder in words.
- Neighbour talk (`NPC.dialogue`, `MemoryStory.npcDialogue`) is one scrolling
  conversation: spoken words in curly quotes, an action in `<em>` on its own
  line, HTML body. Authored arrays join into paragraphs under one portrait.
  Wizard visits and revival stories likewise scroll through their ordered
  sections, preserving each painting and title. Dismissal acknowledges the
  remaining sections together; scrolling never advances narrative state or
  unlocks an offer. Legacy wizard saves resume at their stored section.
  Survivors speak the bible's words: the Breaking,
  fifty years, Mending Lane, the wizard the old folk call Tim; the hood is
  looked at, never asked about twice.
- The opening map shot centres on the player. Once the opening overlays
  clear, it holds for a beat and widens to the normal map view. A finger
  on the map ends the shot early. After the player moves in, the Home sign
  types in on first sight each session.
- Map messages fit `MAP_MSG_MAX` (30 characters) per rendered line, including
  interpolations. Cut copy or use a modal; do not interpolate unbounded POI names.
- Statuses, buffs and timers on the player live in ONE place: the status
  row (`_syncStatusRow`, `STATUS_ROW_CSS`), fixed at the top centre between
  the direction lock and money widgets. Icon-wide columns (at least 36px)
  wrap additional chips into new rows. The unpadded container passes taps
  through; every chip is a button. An action chip (the portal's Return) acts;
  any other opens a Dragon Spirit speech bubble at the chip naming the effect,
  its time left and what it does (`Conditions.describe`, `Buffs.describe`, a
  boss chip's `effect`), with numbers read from the owning rows. The timers stay
  visible behind speech bubbles, which receive taps until dismissed. The row floats above HUD controls
  and below dialogs, with no objective-dependent repositioning. Each buff and condition has
  its own pixel icon beside its countdown. Names and drains stay in accessible labels and hover text. One chip per
  row of `Conditions.DEFINITIONS` (poison, burning, a trap's pin) and of `Buffs.KINDS`
  (`src/buffs.js`: a potion, powder, torch, coffee, the bike, the compass, a
  shrine boon — its expiry field, word and ink). A new timed effect is a
  row there; never a label over the player or a chip of its own.
  `Buffs.extend(save, scene, id, ms)` is the one writer of a row's expiry
  (max(now, until) + ms — a second dose extends, never resets or refuses). A status
  LANDING announces itself from those tables (`_announceStatuses`: the body
  flicks the row's ink, and the row's word pops over the player's head as a
  24px `status`-tier toast in the row's own ink and chip background.
  Each buff and debuff also earns one illustrated introduction per save.
  The painting uses `assets/art/effect_<id>.webp` and the copy uses the
  effect's chip description. Pending introductions survive busy dialogs,
  expiry and reload. Repeat landings still show the map word. The first
  trap shares its introduction with Pinned, and older saves retain credit
  for the trap and poison lessons they have seen.
  Food energy and condition notices stay separate; the food receipt must not
  repeat the condition announcement. A creature's status (sleep, charm, frost,
  fear, psychosis) is a row of
  `Combat.STATUS_LOOKS` and one `Combat.flagStatus` call at its applier;
  render.js flicks and pops its 20px word through `_popCreatureText`.
- Bearings on the map rim are rows of `MARKERS` (app.js). Each row's slot
  holds a list of marks, so any number of them show at once: several
  neighbours' directions, telescope finds, maps and the Pairy together. Writers
  add with `Buffs.withMark`: a mark on the same target replaces or extends,
  a new target adds a mark, and nothing refuses or clears another mark.
  The starter ladder's bearing (`STARTER_MARK`) is the same labelled dot,
  aimed per step by `_starterGuidanceGoal` rather than stored as marks. It appears
  only after its instruction is visible. Location dots sit on their target when
  onscreen, otherwise on the compass edge: a bright 3px-radius core with a translucent
  pulse expanding to a 12px radius every 3 seconds. Labels use their dot’s
  colour and stay beside it; crowded labels do not stack away from their dots.
  Only an edge dot takes a tap (`_tapEdgeDot` toggles its label); a dot on
  its target leaves the tap to the target, so the starter crate under its
  guide still opens.
- Map numbers use toast tiers: `_popEnergy(delta, { ix, iy })` for energy,
  `_popCellNumber` for other cell amounts, `_popDamageNumber` for foes. Name the
  affected cell; body changes default to the player. Body damage calls
  `_flashPlayerHit` when it lands, independently of popup throttling.
- A repeat offer (an offer with `repeat`: a stall counter, the smelter,
  Home Sell, a Workshop) reopens over the map, hiding its own toasts. The
  confirmation lives in the dialog: an explicit `receipt` line, or else
  the `flashLoot` / `flash` toasts its accept raised, captured by
  `showOfferModal` and reprinted as the reopened dialog's status line.
  Never add a second confirmation surface for a repeat offer. Stories earned
  during an accept use the ceremony queue with `defer: true`: the gate tick
  waits for the refreshed shop to close. Duplicate keyed requests must also
  respect deferral rather than draining during the remove/remount gap.
- The Books read list remains a full mechanical panel with every learned book
  in one scrolling list. Reading or rereading a book puts live dark serif text, scrolling when
  needed, on `assets/art/book_page.webp`,
  a full-height illustrated half-book beneath the silver dragon rail.
  `bookPage: true` selects this surface without changing the shared `book_read`
  painting used elsewhere. Closing a reread returns to the book shelf.
- Book stories use direct firsthand excerpts in quotation marks. Occasional
  narrator asides sit outside the quotation in italics (`bookPageHTML`), usually
  one short sentence. Vary length, format, mood and author voice across books;
  use `BOOK_VOLUMES` for named volumes and consistent author voices, and reserve
  humor for some passages. Scholars can quote any page early: foreshadow without
  revealing the player’s identity or the wizard’s secret. Preserve approved
  excerpts and keep `ITEM_GUIDE_TIPS` as the owner of shared item parables. Authors
  describe their world, not interface elements such as work circles or health bars.
- Stepping into an unawakened Temple Nexus core prints or appends the active
  temple's challenge condition (`Temples.challengeText`, e.g. remaining park enemies
  or hidden spirit hint) and updates live on the map while standing inside the
  Nexus. Every temple awakening and every temple trial win names the condition it
  met as a `Condition met:` line: the awakening story's body (the enemy count,
  or the shrine spirit for an enemy-free park), the gift card's `sub`, and a
  repeat win's note. Trial conditions are `TemplePuzzles.WIN_CONDITIONS` rows,
  passed through `Temples.complete(scene, o, condition)`.
- Story delivery separates required, ordered canon from optional, asynchronous
  lore (docs/design/story.txt, ACT STRUCTURE). Memory and restoration are independent
  progress tracks; required events join them through prerequisites and world
  context. A painted panel can carry either layer. Lore never blocks canon.
- Unprompted panels never interrupt an interaction. A memory, a story
  ceremony (`intro`, `prize`, `story` in `_enqueueCeremony`), a pet's first
  story, the fire breath and Maud's greeting wait behind the STORY HOLD
  (`_storyHeld`, asked through `MemoryStory.storyHeld`): a dialog is open, or
  the player tapped anything but the stick in the last `STORY_IDLE_MS`.
  Walking does not hold. The 📜 badge on the map's corner counts what waits
  (`_pendingStoryCount`); idling or tapping it starts a RUN that shows them in
  order, and only a tap outside a dialog ends it. A panel answering the
  player's own act (a receipt, a Book read, a neighbour's talk) asks only
  `_dialogOpen`. A new deferred lane asks the hold and adds to the count.
- The first road-repair panel shows the Hood working alone: “You Start Fixing
  The Roads” / “They are the arteries of civilization.” New saves repair no
  roads until the player taps a damaged road and accepts “Road is in disrepair.
  Fix it for N⚡?” Yes starts the hammer animation and opens the story when the section is mended.
  Choosing No leaves roads untouched and a later tap can ask again. The story's existing
  `trail.greeted` flag remembers consent; saves with restored metres, prizes,
  or a streets epoch count as having consented. After consent each road tap
  mends (or relights) its section without asking. Automatic repair belongs to
  the Engineer's Ring alone; ungreeted legacy saves keep the 50 m threshold
  and two-second delay. Neighbours enter the story at the first
  reward, headed “The survivors are watching”; later rewards use the thank-you
  heading. The first repair and first gift remain separate moments.
- A street variant never pops its painting. The feet's first entry
  (`_tickStreetFeet`) or first restore (`_scenicWalkStory`) only marks it met
  in `save.storySeen` (`StreetVariants.markMet`) and says its map line
  (`StreetVariants` row `flash`). A roadsign shows a fingerpost painting above
  the “Roadside directions” heading. Each row lists a street with its bearings
  underneath and a “Look” button beside the first row for each known variant
  (`StreetVariants.signLooks`). Its own road gets a “Here” row first if no
  bearing names it. A Look opens that variant's painting and story;
  its Back returns to the directions. After it is met the map line pops when
  a street of that kind enters the lit reach (`_tickStreetSight`, on its
  nearest lit cell) or the feet step onto it, on one per-story
  `STREET_FLASH_GAP_MS` clock.
  Medium roads tell the Old Trade Road story; large roads tell the Ancient
  Highway story. Their identities come from the mapped road class and have
  separate first-visit records, without assigning a street variant. The
  existing Old Trade Road record remains valid for returning players.
- Tapping a dilapidated section repairs it, and tapping a mended section with
  lamps relights them (`road-repair` handler); a mended section with no lamps,
  or one out of reach, flashes its street's title instead. A walking path is
  never dilapidated, so a tap on one never asks to repair it; its lamps light
  as the feet pass. The tap is read
  at its own point inside the cell (`StreetVariants.roadAtPoint`, through
  interact.js `roadUnderTap`), because most road cells are only partly
  covered by their band and some are crossed by two ways. Each band that
  reaches the cell (the overlay's stroke, `WorldGen.roadOverlayWidthM`
  wide, but never under `TAP_MIN_HALF_M` from its centreline, so a
  footway narrower than a fingertip still answers) is tested at that
  point, and the nearest centreline holding it wins. That way names an MD/LG road's story, the themed dressing section
  cut from it there, or its tier's ground line. A tap that misses every
  band reads as the ground beside the road and offers no road repair.
  Without line geometry the cell decides (`StreetVariants.streetNameAt`).
  That cell rule is the feet story's row, except inside a Nexus: the Nexus
  clears the dressing marks, but a path keeps its theme, so the tap still
  names it while the feet story stays with the Nexus. Point and cell agree
  there, because both read `dressingLines`.
  Other surface ground inside a Nexus, the verge beside a band included,
  flashes its zone variant's name
  (`zoneVariantNameAt`, the `WorldGen.zoneAnchorAt` winner): non-tillable
  ground through `flavor`, bare tillable ground with no seed selected through
  the last handler, `zone-name`. Home, cave and discarded cells, and
  underground taps, keep their own lines.
- Story panels use a direct second-person narrator focused on the current
  experience: what happens, what the Hood notices, and how people respond.
  Keep them to one or two short sentences with occasional sensory detail.
  Avoid clever observations, implied lessons, and explanations of the Hood's
  thoughts. State emotions plainly when they matter. Preserve story beats and
  useful facts without early revelations. Do not assume the player's time of
  day or weather. Books and spoken dialogue retain their separate voices.
- Story panels, books and item descriptions carry at most one useful fact,
  told through the world, physical sensations or a character's voice. Hint at
  the advantage and leave exact effects for discovery. Confirmations state
  the choice and direct outcome concisely; keep prices and required quantities
  clear. Exact mechanics belong in brief action feedback or dedicated Stats,
  derived from owning constants. Keep safety and technical recovery instructions
  direct. Preserve `PLAY_TIPS` order for saved reading progress; secret uses
  stay out of public item descriptions (sapphire taming stays in the closing riddle).
- Numeric tiers are internal jargon. Player-facing item and shop quality uses
  the shared rarity badge names (Basic, Common, etc.) and their colors, never
  labels such as "Shop tier 1" or "T4".
- Loot identity by place uses per-context `favourite`; general frequency uses
  `dropWeight`.
- A neighbour's talk is its ROLE, a row of `NPC.CULTURES[culture].roles` with a
  label in every `NPC.LABELS` culture and a branch in `NPC.dialogue` that reads
  an owning ledger (restoration, lamps), never a count of its own. A zone's
  story in a resident's voice is the `keeper` column of `Zones.ZONE_KINDS`.
  The story neighbours in the starting area (`NPC.STORY_ROLES`, seated by
  `Starter.placeSafeAreaWarden`) arrive by the memory ledger (`minMemories`
  per role, re-run from `_bankDiscovery` and
  `NPC.tickArrivals`) and speak through `MemoryStory.npcDialogue` by act; a
  new story voice is a role there, not a new placer or dialog path. A row's
  `arrives` names the one other way in: Maud by rescue (below), Cobb the
  miner from underground (`LostMiner`: seated once on the first level under
  the starting area, out of sight of the stairs; the talk that finds him marks the
  save, stamps him met, and he comes up to the lane with the others; his
  surface lines and torches are `LostMiner.dialogue` and
  `NPCBenefits.GIFTS.miner`). Ordinary
  residents are drawn in full by `NPC.spawn` but seated by `NPC.arrivals`:
  they return with memories, off screen, and wait on fixed, evenly spread
  pins around the starting GPS location (`homeWaitBand`). A completed delivery
  opens a restored plain house, and moving in is the player's choice: an
  unhoused neighbour's talk shows "(offer home)" (Tilly included), and taking
  it moves them in to wander near its entrance, thanking the player in their
  housed voice. generation.md owns the offer and saved assignment rules.
  a named zone's keeper stays. The warden's home plea is a tap, never a splash.
  The stranger (Ayo in human form) is such a role, flagged `transient` so a
  delivery never houses her; the lane's gossip about her is one extra page per
  neighbour per round (`MemoryStory.STRANGER_RUMOURS`, recorded in
  `save.memoryStory.strangerRumours`), not a line of its own.

Tests: `scene_art`, `duration_notation`, `copy_voice`, `energy_pop`, `hit_flash`,
`item_descriptions`, `books`, `story_neighbours`, `stranger`, `buffs`.

## Furniture

Placed furniture opens a dismissible `makeModalShell` panel with its world
sheet slot shown at exactly 3× (96×192px) above its name, rarity badge and description.
Slots are 32×64 with bottom-seated 32×32 pieces, including both lamps; only
the Grandfather Clock uses the full height. The
portrait preserves the placed orientation; the category badge keeps the item icon.
The main action uses the catalog ability label: Wash, Sleep, Reflect or Plant.
Wash clears harmful conditions; Reflect opens a compact ten-swatch colour picker;
Plant explains how to select a seed and tap the pot. Abilities recheck the owned
Home cell at commitment; outdoor use refuses. Mirrorable pieces also offer Flip there; Pick up is a
ghost control in a separate top-right row. Flip saves the placed orientation and
updates the map and portrait. Pickup checks bag capacity and accepted quantity
before removing the placement, then refreshes inventory and persists explicitly.

Tapping a delivered residential house opens its compact furniture inspector.
The header pairs a 48px resident portrait with the house name and luxury score,
without a category icon. Four slots in a two-column grid show furnishings from
highest luxury to lowest, each with 24×48px art, name, contribution and Pick up
control; unused slots retain dashed borders. All four slots fit without scrolling
on phones. Tilly's only description is “Tilly sometimes helps you water your
crops.” Other residents retain their benefit summary and visit message. Furnishing
instructions and replacement explanations are omitted. A vacant delivered house
shows its empty slots and explains that it is ready for an available neighbour;
furnishing starts after the neighbour moves in.

Home's sign reads "Home (Rank)", with no score: the rank is the
`MemoryStory.luxuryRank` descriptor for the luxury milestone thresholds
(Bare below 4, then Homely, Comfortable, Fine, Grand, Regal). It is the one
Home label, shown at all hours, typed out with Home's introduction, and
re-read from `Furniture.luxuryOf` every frame so it changes as furniture does.
The map never shows the score itself: Home's Sell and Upgrade dialog carries it
as "Luxury N" on its label chip. While the player is inside, the sign rises out
of the roofless room to sit `HomeArea.INDOOR_SIGN_GAP_PX` above the lit
silhouette's top (`Lighting.indoorTopPx`), in the mask's dark outside.

Old Archive Court's existing style deterministically selects delivery or luxury
jobs without changing castle style assignment. The luxury card is titled
“A respectable address”, with “We don't admit rabble here!” beneath it: reach
the luxury the `LUXURY_NEED` table in `src/quests.js` asks for at that assignment order (3 for the
first Archive, 16 after) in the active Home for 60 coins. Opening, progress events and claiming
reread current luxury; placement does not accumulate quest progress. A decrease
before claiming blocks completion. Castle ownership stays permanent after claim.

Bed and Inn share `_presentSleep`: show the furniture frame or Inn booth art,
fade the camera to black, run the source transaction exactly once, then fade
back. `cameraBlackout` also supplies teleport's camera transition, without owning
its particles or movement guard. Headless scenes commit immediately. Bed sleep
rechecks the placed record, owned Home cell, bed gate, lockout and missing energy
at black. Inn sleep retains payment, bed-gate and failure checks; only success
queues its receipt. Both run `Rest.sleep` ([combat](combat.md)), persist after
the transaction, and refuse with "Rested. Back in <wait>." while the shared
four-hour gate runs.

## Live weather

`Weather` asks the relay for the current conditions at the player's projected
latitude and longitude once an hour, or after one kilometre of movement.
The relay owns the WeatherAPI credential and returns only precipitation kind,
temperature, wind speed, condition code, today's forecast high and low, the
place's UTC offset, and measurement and cache times. The client never calls
WeatherAPI directly. A disabled or unreachable relay leaves the last good
state in place without player-facing network errors.

Between measurements `Weather.currentTemp` moves the last reading along a
half-cosine daily curve through the forecast low (dawn) and high
(mid-afternoon), `Weather.EFFECTS.diurnal`; gameplay bands use the same value.
The readout beside the map has no background and shows only the temperature,
`windy` above `Weather.EFFECTS.windyKph`, and one condition word
(`WeatherCodes.labelFor`: drizzle, rain, sleet, snow, fog or mist). The wind
reading is a modelled 10 m sustained speed that can be two cache hours old,
and a player between houses feels about half of it, so the windy bar sits at
a strong breeze (Beaufort 6), not the fresh breeze that twice drew "it says
windy on a calm day"; whirlwind gates derive from the same table row.

Falling precipitation uses the native turquoise water-drop phases from Rogue
Adventure's `RA_Atlantis_Animated01.png`. `Weather.EFFECTS` is the single owner
of weather bands, colors, multipliers, durations and cadences, including the
`Weather.KINDS` precipitation view. The overlay sits above the world and below
the HUD, accepts no input, and stops underground.

Weather gameplay is surface-only and runtime-only: it never enters generated
tile cache keys or saved object identity. Rain waters one deterministically
ordered growing crop per cadence through `Crops.waterOne` without a can jump.
Above 28°C, tapped work costs twice its ordinary Energy price and gives a
rate-limited “It’s too hot!” notice; entering water grants the status-row-only
Hardworking buff for ten minutes and cancels that surcharge. At or below 0°C,
water entry applies the `Conditions.DEFINITIONS.frozen` row. Hot and cold
surface births deterministically reweight plain slimes toward fire and
ice-blue splitting slimes without changing their spawn ids.

`Whirlwinds.CONFIG.wind` owns wind-driven tornado frequency, group size and
cooldown. Whenever the readout says `windy` (`Weather.windy`), weather tornadoes
may rise in every surface biome and stronger wind raises larger groups. The shared hazard gate still
excludes roads, restricted land, kindergarten cells and private ground, while
`HomeArea.isNear` keeps the starting area calm.

The sole lighting pass receives a faint red or blue profile tint and a matching
player aura. In winter, wild `longgrass` sprites use the table's warm-yellow
per-sprite tint. Longgrass regrowth deadlines remain numeric and unchanged in
the save: a runtime foreground-cold offset pauses their comparison clock, then
normal progress resumes when the cold band ends. The short terrain grass fill
has no longgrass painter, so it is not rebuilt or recolored.

## Schoolyard tile game

Schoolyard field flags start a round when walked onto. The HUD shows score,
seconds remaining, and an eastward shift countdown. Colored inset outlines
preview the next pattern, which wraps east by one tile every three seconds.
Blue gives one point per accumulated second on blue; red subtracts three per
accumulated second on red. Purple gives five immediately, then becomes blue
until the next shift. Pulsing brightness does not change a tile's scoring.
Rounds stop at 30 seconds of active play; dialogs, background tabs and being
downed pause the clock. Leaving the surface cancels the round. Final scores
remain visible until another round starts; leave and re-enter the flag cell to
replay. These scores are local minigame scores, not inventory currency.

### Home-bound memory events

Memory discoveries still bank immediately, but their queued narrative panels wait
until the player returns inside Home's surface ring. Pending memories survive
reload and are consumed only when acknowledged. The story badge counts them
only inside that ring (`_pendingStoryCount` asks `MemoryStory.atHome`), so it
never offers a panel the drain would refuse. Deliberately opened NPC and
wizard conversations remain tied to their own locations.

Home luxury thresholds 4/16/36/64/100 each bank one real memory once per save,
titled Living like a Neighbour / Craftsperson / Merchant / Noble / Monarch.
These domestic panels use the same Home ring, story hold and acknowledgement
queue as other memories. If the reward reaches a numbered story scene, its
domestic panel is followed by that scene without a second memory reward;
tower gates remain unchanged. Pickup and Home moves never remove earned milestones.

Maud's rescue unlocks at six lifetime memories, then waits for a home visit.
Cobb the miner is found, not met: the one `LostMiner.seat` on the level-one
cave tile under the starter anchor, drawn from the generated layer by the
starter tile's id, waits until the player speaks to him there.
Her encounter is seated around Home, never around the travelling player; her
archer still obeys the normal Home ward and spawn gate. Existing remote rescue
placements move home without resetting rescue progress or granting a second gift.
