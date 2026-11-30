# Dragon Hood

A GPS farming RPG played on real-world map data: walk your neighbourhood, open
the places on it, farm, trade, fight, and restore the wrecked streets and
houses around your Home. Mobile web first (desktop supported), rendered with
Phaser 3 over OpenFreeMap vector tiles. No build step — `index.html` loads the
source modules directly as `<script>` tags.

(Formerly "Terracart" / "Pocket Acres". Save and storage keys keep the
`terracart.*` prefix on purpose, and the relay server is still
`terracart-relay`.)

## Run it

Serve the repo root over HTTP (a service worker + `fetch` are used, so
`file://` won't work) and open `index.html`:

```sh
python -m http.server 8000      # then visit http://localhost:8000
```

GPS drives the player on mobile; WASD / arrow keys (or the on-screen stick) on
desktop. `?sandbox=true` swaps the start tile for a hand-laid test world with
one of everything — see [docs/process/SANDBOX.md](docs/process/SANDBOX.md).

## Test it

```sh
npm run test:fast               # development checks + static audits
npm run test:stress             # measured slow simulation/generation files
npm test                       # complete headless suite before publication
npm test -- --file particles.test.js  # focused file, regardless of suite
```

The headless suite needs Node.js; it can also run directly with
`node test/node/run.js`. See [test/node/README.md](test/node/README.md).
`npm run test:browser:docker` runs the browser harness with Docker;
`npm run test:browser` uses local Python Playwright and Chromium with the repo
served on port 7731. Both need the tile fixtures described in
[tools/README.md](tools/README.md#prerequisites).

Other commands: `npm run cache:check`, `npm run cache:write`,
`npm run assets:inventory`, and `npm run test:relay` (install relay dependencies
with `npm --prefix server ci` first). See the [tool index](tools/README.md)
for previews, generators, audits, and performance checks.

## Layout

```
index.html            Entry point + inline UI/CSS. Loads src/ modules in order.
sw.js                 Service worker (precache shell + cache map tiles). Must stay at root.
manifest.webmanifest  PWA manifest; icon-192/512.png are the PWA icons.

src/        Game source (vanilla JS, global scope, load-order dependent). The big ones:
              app.js          the Phaser scene: wiring, HUD, dialogs, per-frame update
              scene_*.js / modal_shell.js   scene mixins app.js installs (create, geo, creatures, consumables, venues, streets, shops, modals)
              worldgen.js     map tiles → terrain grid, objects, creatures (seeded)
              render.js       the world draw pass (RENDER_SPEC, painter rule, seat pass)
              lighting.js     the lightmap — the only lighting pass
              interact.js     tap dispatch (TAP_HANDLERS)
              interactables.js  declarative tap-driven world-object registry
              items.js / loot_contexts.js / rarity.js / loot.js / shops*.js / gear.js   catalog + economy
              combat.js / wizard.js / quests.js / play_tips.js / trail.js / streets.js   systems
            plus small pure cores (coords, energy, inventory, crops, fog, traps,
            lairs, buffs, comet_ring, difficulty, …) that the headless suite loads directly.
vendor/     Third-party libraries (phaser.js — see vendor/README.md).
assets/     Game art the build loads (Character/, Enemy/, Farm Animals/, Icons/, Objects/, art/).
data/       Static data sidecars (satextract_osm.geojson and its sources).
docs/       Design, rules, drafts and historical reports — see docs/README.md.
tools/      Dev/debug pages and audit scripts (not shipped); cachebust.js lives here.
test/       node/ (headless suite) and the browser harness.
server/     Multiplayer relay: presence, pings, shared enemy hits (Node WebSocket) — see server/deploy/README.md.
satextract/ Offline satellite/OSM feature extraction for the data sidecar.
```

## Game modes

The How-to-play card asks a new save which game it wants, once (`save.mode`,
kept for the life of the save):

- **Casual — enable tutorial.** Adventure, with the fighting halved for this
  player: half the hostile population shown (a stable per-id hide of the shared
  world, `EnemySpawns.modeShowsEnemy`), half the damage taken after armour,
  foes attacking at half the rate, at most one guard per garrison, and twice
  the peaceful animals (a reserve seated apart from the shared world).
- **Adventure — enable tutorial** (save id `easy`). The starter ladder and its
  green arrow, the supply-crate trail, and a pest-free home until the first
  harvest; farming, exploring and rebuilding are the loop.
- **Aaarrrggghhh — no tutorial** (save id `hard`). Steeper trade prices
  and a thinner Home sale price, and 2.5× incoming damage after armour.
  There is no pest amnesty, deer are sent at your crops, and roadside traps are more
  common. Enemy health, ordinary populations and ruin garrisons are
  generated the same for every mode, so players can fight the same enemies together;
  Adventure wakes at most two guards of any one garrison, Aaarrrggghhh the whole of it.

Every mode starts with no coins. Every number that differs lives in
`src/difficulty.js` as a multiplier over the base value, read at the site that owns that value;
`test/node/difficulty.test.js` pins the table and its consumers.

## Where the rules live

- **[CLAUDE.md](CLAUDE.md)** — working rules and the QC invariants. It is the
  authority: when a note and CLAUDE.md disagree, CLAUDE.md wins.
- **[docs/design/spec.txt](docs/design/spec.txt)** — the design spec: what each system does
  and why. The code is the authority on numbers.
- **[docs/process/QC_RULES.md](docs/process/QC_RULES.md)** — the art/asset checklist.

## Conventions

See [CLAUDE.md](CLAUDE.md). Notably: the `?v=` on every `index.html` script tag
and `SHELL_VERSION` in `sw.js` are derived from file bytes — never type them;
run `node tools/cachebust.js --write` after the last edit.
