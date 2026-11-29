// ─────────────────────────────────────────────────────────────────────────
// Zones — Nexus places and their influence zones (ZONE_KINDS): the Quarry, the Shore, the
// Sacred Grove, the Old Stones, the Tar Yard.
//
// A few kinds of place stamp their character on the ground around them:
//   quarry  — no POI: parking-lane geometry, buffered by ZoneCoverage
//             quarrySteps (anchor.generated === 'parking_lanes')
//   beach   — a beach POI or natural=beach polygon (anchorOf)
//   grove   — a park POI (poi class park / subclass park)
//   stones  — a CHURCH (a place of worship WorldGen.worshipFaith calls
//             christian — its subclass, or a church's name when the tile
//             gives no faith): the invented churchyard round it
//   tar     — a fuel station (fuel / fuel; charging stations are NOT anchors)
// Unnamed parks (no POI) and charging stations are no anchor. Named park-layer
// labels (including nature reserves) enter through WorldGen.parkPoiLayer.
// Nor is anything SENSITIVE (WorldGen.isSensitivePoi — the one table): a
// REAL cemetery is quiet green space (no Old Stones Nexus, no headstones, no
// hoards, no ghosts; its cells are quiet land, WorldGen.QUIET_LAND), and a
// synagogue, mosque, temple or any place of worship whose faith the tile does
// not name mints nothing at all — no Nexus, no rocks, no chest.
//
// ── THE ANCHOR AND ITS RADIUS (seam-safe by construction) ─────────────────
// A POI anchor uses a mapped point; a generated-site anchor uses site geometry.
// For POI anchors, the OpenFreeMap poi layer carries a 1024-unit
// buffer (POI_BUFFER_UNITS — ~370-410 m at play latitudes), and every copy of
// a point in a neighbour's buffer is bit-identical to the owner's, so every
// tile that can see an anchor computes the same numbers for it:
//   upm(row)  generation metres per MVT unit of the ANCHOR's own tile row
//             (WorldGen.cellsPerEdgeForTile(row) · CELL_M / 4096) — never the
//             observer's, so two rows agree across the N / N±1 seam;
//   merge     a same-kind anchor within MERGE_M of one with a smaller (gy, gx)
//             key is dropped (double-mapped stations, shared church halls);
//   q         local crowding: Σ (1 − d/W) over surviving same-kind anchors
//             within W = windowM(row) (≤ W_MAX_M, shrunk only where the buffer
//             could not hold W + the widest ragged edge + MERGE_M);
//   R         clamp(R_kind / (1 + q), minR ?? R_MIN_M, R_kind) — the kind's row limits.
// The window fits inside the buffer, so q (and R) are the same from every
// tile: the design sweep measured 490 anchor×tile evaluations, 0 mismatches.
//
// ── THE INFLUENCE ZONE AND THE HALO (a Nexus writes terrain) ───────────────────────
// Grove anchors locate shrines and patterns; their ground comes only from
// the park polygon and fringe. Other kinds retain point-based influence.
// A cell c belongs to an anchor when d(c) ≤ edge(c) = R·(1 + EDGE_JITTER·
// (2·noise(c) − 1)): a RAGGED disc. noise is 2-octave value noise over the
// cell centre in GLOBAL MVT units (tile·4096 + local) — continuous across
// every seam, row seams included, and the same for every player (never a
// per-tile rng). Strength s = 1 − d/edge. One winner per cell: highest s
// (quantised to a byte), then the rarer kind, then the smaller key — so no
// visiting order can change a cell.
// Inside the winner's disc the HALO repaints ONLY lot and commercial ground
// (RESIDENTIAL, COMMERCIAL, WASTELAND — HALO_OVER) to the Nexus's own terrain
// (T.GROVE / T.CHURCHYARD / T.TAR_YARD). Everything else — parks, roads,
// buildings, water, forest — keeps its code. The halo runs at the END of
// rasterizeTileSteps (after the mineralrock cleanup, the occupancy pass and
// the street dressing), so no older stream or cull sees a different grid;
// what moves is only what reads the grid later (spawnInTile's fauna, traps,
// X marks) — accepted by the owner for the cells a Nexus repaints.
//
// ── THE PARK FRINGE (a park spills past its border) ──────────────────────
// Around EVERY park polygon (named or not; worldgen collects them as it
// paints T.PARK, with their BiomeProfiles park CHARACTER) a ragged band of
// halo ground: GROVE round a park, CHURCHYARD round a cemetery (the LOOK of
// a graveyard's edge only — no anchor, no stones, nothing laid), repainting
// ONLY the halo's own set (RESIDENTIAL / COMMERCIAL / WASTELAND, recorded in
// fld.under like the halo) out to FRINGE_M·(1 ± FRINGE_JITTER) metres of the
// polygon's edge (≤ 10 m), bent by valueNoise2 at the cell's GLOBAL point.
// Seam-safe: the source landcover / source landuse layers carry a ~64-unit (~23 m) buffer,
// so a park across a seam is in view for the whole band (fringeSteps
// rasterizes the parks into a grid padded past the square). Past the band,
// out to FRINGE_FILL_M, a LIGHT smattering of the character's `filler`
// (long grass for a meadow / common, shrubs for a wooded / formal park) —
// per cell off a hash of the global cell, on the spawn rule (dressSteps).
// The fill's outer ~7 m can see past the buffer's reach at a seam and stop
// short there: accepted, it is a light scatter. It runs AFTER the Nexus halo
// (a Nexus's own ground keeps its code) and is terrain + filler only: no
// anchor, no story, no Nexus. It has no influence zone (Zones.at stays null).
//
// ── THE NEXUS FOCAL LAYOUT ────────────────────────────────────────────────────────────
// Each anchor arranges a focal layout of interactables around its POI, one of
// 1-3 per kind picked by the anchor's nexusPattern (a hash of its global point):
//   grove   rings of wild roses / a ring of trees / roses inside trees, or a
//           SYMMETRIC figure about the POI cell (compass roses, mirrored
//           flower beds, trees / shrubs at the four diagonals — laid WHOLE by
//           the anchor's own tile, shifted outward together when blocked, or
//           dropped: never lopsided) — weighted among the patterns that suit
//           the park's CHARACTER (GROVE_PATTERNS, roses kept the rarer prize;
//           keyed off BiomeProfiles.parkCharacterAt at the anchor, the key the
//           park polygon around it and its POI pad read too), plus ONE shrine
//           (grove_shrine: a daily gift, a light) beside the chest
//   stones  churches take NO fixed pattern:
//           THE GRAVES are a PER-CELL rule over the churchyard halo — a
//           walkable CHURCHYARD cell of the anchor's disc on the grave-row
//           lattice (GRAVE_ROW / GRAVE_COL global cells) holds a headstone
//           when a hash of its global cell passes HEADSTONE_P · s — so the
//           stones wrap the church building (a POI inside a footprint put
//           most of a fixed pattern on BUILDING cells) and are seam-safe by
//           construction. A grave is INVENTED: it passes the laying tile's
//           isSpawnCell as an 'enemy' spawn (a tap raises a ghost), so no
//           headstone ever stands on a real cemetery / grave_yard cell
//           (QUIET_LAND — INVALID) nor on the streets round a church that
//           stands ON cemetery land (WorldGen.churchyardBufferM — SUPPRESSED).
//           EVERY stones anchor also scatters plain rocks over its halo
//           (CHURCHYARD_ROCK_P · s, denser at the core), all wearing ONE
//           look (SpriteLayout.CHURCHYARD_ROCK_VARIANT, the `rockVariant`
//           field — the frame and the drop follow it)
//   tar     a grid of tar pits (they SLOW — app.js _bodyHold), a ring of tar
//           with flint inside, or a tar cross — an OIL-STAINED LOT, nothing
//           more. No garrison: a fire enemy at a live forecourt is the one
//           thing a fuel station must never hold (Sep 2026; lairs.js keeps
//           its 'tar' tier row, but nothing here pushes it).
// THE PATTERN IS THE ANCHOR'S, NOT THE TILE'S — so it is whole across a seam.
// It centres on the anchor's own POI cell in the ANCHOR's tile grid
// (nexusCentre: floor(local point · N_row / 4096), N_row the anchor row's
// cellsPerEdgeForTile) — never on the chest's final cell, which worldgen may
// slide (offsetForPlacement) where no neighbour can see. Each piece's
// anchor-grid cell centre is taken to a GLOBAL MVT point and then into the
// observing tile's grid (nexusPieceCell — a north/south seam may change N).
// EVERY tile whose square a piece lands in lays it (field.reach: the anchors
// whose focal-layout box touches the square, whether or not their influence zone won a
// cell here), and only that tile — nothing is laid twice. The draws are one
// stream per anchor (key ^ SALT_NEXUS: the species, then one per piece, laid
// or not — nexusPlan), replayed alike by every tile, so a piece has the same
// variant whichever tile lays it. The chest stamp, the grove shrine (seated
// beside the chest) stay the OWNER's (the anchor's point
// in its square — the tile that mints the chest).
// A piece whose cell is blocked (a building, the road, something there)
// walks OUTWARD along its ray from the centre to the first free cell, at most
// RESCUE_CELLS on, inside the tile that owns its cell (a rescue never crosses
// into a neighbour's square, so no piece is laid twice).
// Every piece passes the LAYING tile's WorldGen.isSpawnCell with its roadMask +
// occupied (and the grove crowding reads that tile's occupancy), claims its
// cell, and has a tile+cell id of the tile that lays it (one physical piece,
// one id) — the save only ever sees the existing delta lists (picked,
// chopped, brokenRocks, opened, caught). The chest keeps its id;
// it is stamped `zoneNexus` and loot.js pays it ZONE_NEXUS_TIER_BONUS.
// NO DECORATIVE PROPS: every standing thing here is interactable or a hazard,
// one art per interactable.
//
// What this is NOT: a lane of its own for any mechanic. Tar is the burned
// row's slow (StreetVariants.SLOW_KINDS, _bodyHold); a headstone's ghost is
// raiseGhostAt's; the shrine's gift is the coin-burst daily ledger; stories
// are _storySplashOnce.
//
// Pure: no Phaser, no DOM. Reads WorldGen / SpriteLayout / fnv1a at CALL
// time, so it loads before worldgen.js. Audit: test/node/zones.test.js.
// ─────────────────────────────────────────────────────────────────────────
(function (root) {
  'use strict';

  const EXT = 4096;
  // ── The field's numbers (design §3; the owner's radii) ──────────────────
  const POI_BUFFER_UNITS = 1024;
  const W_MAX_M = 200;
  const R_MIN_M = 30;
  const MERGE_M = 40;
  const WINDOW_MARGIN_M = 5;
  // The ragged edge of point-based Nexus influence: ± this share of R.
  // Grove ground follows its polygon and fringe instead.
  const EDGE_JITTER = 0.25;
  // The noise lattice, in MVT units (~37 m at play latitudes), and its octave.
  const NOISE_UNITS = 96;
  // The influence zone's CORE (the story trigger): s at or above this.
  const CORE_S = 0.5;
  // The most anchors one tile's field indexes (Uint8 slots, 0 = none).
  const MAX_FIELD_ANCHORS = 255;

  // ── The kinds ────────────────────────────────────────────────────────────
  // `code` is the Uint8 kind code and the rarity rank (ties go to the higher).
  // `terrain` names the WorldGen.T code the halo paints. `story` is the
  // _storySplashOnce key and default painting stem; `art` overrides the painting.
  // `attracts` { species: [min, max] }: the FAUNA ATTRACTOR column (scene_creatures.js
  // _seatFaunaOnFavouriteGround) — each Nexus draws a seeded small quota of
  // the nearest existing animals onto its eligible ground. Never adds animals.
  // `keeper`: what the Nexus keeper (the NPC role — npc.js, one guaranteed
  // per Nexus kind with residents) says, rotating by day: the Nexus's story in
  // the voice of the one who tends it. The splash `body` is the narrator's;
  // this column is the resident's. Tar has no residents (NPC.cultureFor).
  // `temple: true` marks Temple-bearing Nexus kinds that raise their temple by
  // claiming a building (worldgen's footprint classification): the grove (a
  // generated marine grove counts - it is a grove), the old stones and the
  // tar yard. The shore and the quarry never claim a building.
  const ZONE_KINDS = {
    quarry: { code: 5, R: 21, terrain: 'ROCK', story: 'zone_stones', art: 'zone_quarry', title: 'Quarry',
      body: 'Blue crystals glint among the broken stone. You step through the rubble for a closer look.',
      flash: 'A quarry of broken stone.',
      keeper: ['<em>Kicks a loose stone aside.</em>\n“The lanes here were paved once. The Breaking cracked the stone, and the blue crystals grew in the cracks. Mind your footing.”'] },
    beach: { code: 4, R: 70, maxRadiusCells: 10, terrain: 'GROVE', story: 'zone_grove', art: 'zone_shore', title: 'The shore',
      body: 'An old shrine stands above the sand. You pause beside it and listen to the waves.', flash: 'The shore opens ahead.',
      keeper: ['<em>Brushes salt off the shrine step.</em>\n“This shrine was here before the Breaking, and the sea never noticed the Breaking at all. I sweep the salt off each morning.”',
        '“The tide keeps its own hours. Whatever the Warmonger burned, it never learned to burn water.”'] },
    grove: { code: 1, R: 60, influence: false, terrain: 'GROVE', story: 'zone_grove', title: 'A sacred grove', temple: true,
      body: 'Trees crowd around an old stone shrine. You approach along its carefully cleared steps.',
      flash: 'A sacred grove. Hush.',
      keeper: ['<em>Glances up at the leaning trunks.</em>\n“The trees leaned in to hide this shrine the night the roofs fell. They have not straightened since. I keep the stone swept and the lantern lit.”',
        '“The deer come here at dusk. They came before the Breaking and they came after. Nothing in this grove was ever the Warmonger’s.”'] },
    stones: { code: 2, R: 15, minR: 15, edgeJitter: 0, terrain: 'CHURCHYARD', story: 'zone_stones', title: 'The old stones', temple: true,
      body: 'Moss covers the stones around the old chapel. You walk towards the lantern by its door.',
      flash: 'The old stones. Walk softly.',
      keeper: ['“These stones are older than the chapel, and the chapel is older than the town. Someone has lit its lantern every night since the Breaking.”\n<em>Lifts the lantern.</em>\n“Tonight it is me.”',
        '<em>Speaks barely above a whisper.</em>\n“Walk softly. The names on these stones remember a quieter world than ours.”'] },
    tar: { code: 3, R: 37.5, minR: 22.5, terrain: 'TAR_YARD', story: 'zone_tar', title: 'The tar yard', temple: true,
      body: 'Thick tar pools across the old fuel yard. It drags at your boots as you cross.',
      flash: 'The tar yard. Mind your feet.',
      keeper: ['“Nobody keeps this yard. The tar keeps itself.”'] },
  };
  const R_MAX_M = Math.max(...Object.values(ZONE_KINDS).map((k) => k.R));
  const R_EDGE_MAX_M = R_MAX_M * (1 + EDGE_JITTER);

  // The one standing prop per grove: the shrine seats on the first free cell
  // of the rings radius 1..SHRINE_SEAT_R (WorldGen.RING_ORDER: N first, clockwise).
  const SHRINE_SEAT_R = 3;

  // ── Headstones (Old Stones — a church's invented churchyard only) ────────
  // A tap raises a ghost this often, at any hour (creature_ai.js raiseGhostAt);
  // HEADSTONE_HOARD_SHARE of them — by a hash of the stone's own id, so the
  // same stones for every player — hold a one-off low-tier find, rolled from
  // HEADSTONE_CONTEXT at HEADSTONE_TIER and spent in save.opened.
  const HEADSTONE_GHOST_P = 1 / 3;
  const HEADSTONE_HOARD_SHARE = 0.2;
  const HEADSTONE_CONTEXT = 'chest:lowtier';
  const HEADSTONE_TIER = 1;

  // ── The park fringe (see the header) ─────────────────────────────────────
  const FRINGE_M = 8;                 // band reach at noise 0.5 (metres)
  const FRINGE_JITTER = 0.25;          // ± share of FRINGE_M → 6..10 m
  const FRINGE_NOISE_UNITS = 48;       // ragged-edge lattice, MVT units
  const FRINGE_NOISE_SALT = 3.7;
  const FRINGE_FILL_M = 15;            // the smattering's reach past the edge
  const FRINGE_FILL_P = 0.10;          // its chance at the edge, → 0 at FILL_M
  // The shrine's daily gift: one roll of this context, once per UTC day per
  // shrine, in the coin-burst ledger (save.coinBurstClaimed[id + dayKey]).
  const SHRINE_CONTEXT = 'treasure:shrine';

  // 0..1 off a GLOBAL cell (tile·N + local) and a salt — one per-cell stream
  // per use, the same for every player; a cell belongs to one tile, so each
  // is decided exactly once. (util.js's murmurMix32 / u01.)
  function cellU01(gx, gy, salt) {
    return u01(murmurMix32(Math.imul(gx | 0, 0x27d4eb2d) ^ Math.imul(gy | 0, 0x165667b1) ^ salt));
  }

  // ── Detection ────────────────────────────────────────────────────────────
  // What kind of anchor a poi feature is, or null. The sensitive-place table
  // answers FIRST (WorldGen.isSensitivePoi — one table everything reads): a
  // memorial, a real cemetery, a place of worship that is not a church
  // (WorldGen.worshipFaith) is no anchor. What is left of worship IS a
  // church, and a church is the invented churchyard (the stones, the graves).
  function anchorOf(tags) {
    const t = tags || {};
    const WG = root.WorldGen;
    if (WG && WG.isSensitivePoi && WG.isSensitivePoi(t)) return null;
    const c = t.class, sub = t.subclass;
    // Source tags are canonical across buffered tiles. Never infer an anchor
    // kind from a clipped polygon centroid or a tile-local neighbour scan.
    if (c === 'beach' || sub === 'beach' || t.natural === 'beach') return { kind: 'beach' };
    if (root.BiomeProfiles ? root.BiomeProfiles.isParkPoi(t) : (c === 'park' && sub === 'park')) return { kind: 'grove' };
    if (c === 'fuel' && sub === 'fuel') return { kind: 'tar' };
    // A church, by the table above (without WorldGen loaded: the tag alone).
    if (c === 'place_of_worship' && (WG || sub === 'christian')) return { kind: 'stones' };
    return null;
  }

  // Generation metres per MVT unit of tile row `row`, and the q window there.
  function upmRow(row) {
    const WG = root.WorldGen;
    return WG.cellsPerEdgeForTile(row) * WG.CELL_M / EXT;
  }
  function windowM(row) {
    return Math.min(W_MAX_M, POI_BUFFER_UNITS * upmRow(row) - R_EDGE_MAX_M - MERGE_M - WINDOW_MARGIN_M);
  }
  function radiusFor(kind, q) {
    const { R: Rk, minR = R_MIN_M } = ZONE_KINDS[kind];
    return Math.max(minR, Math.min(Rk, Rk / (1 + (q || 0))));
  }
  // The anchor's identity: its GLOBAL MVT point, hashed.
  function anchorKey(gx, gy) {
    return (Math.imul(gx | 0, 73856093) ^ Math.imul(gy | 0, 19349663)) >>> 0;
  }
  const keyLess = (a, b) => a.gy < b.gy || (a.gy === b.gy && a.gx < b.gx);

  // Every anchor the poi layer shows this tile (its square + buffer), deduped
  // by kind + point. Tile-local MVT points → global.
  function collectAnchors(poiLayer, tx, ty) {
    const out = [];
    if (!poiLayer || !poiLayer.features) return out;
    const seen = new Set();
    for (const f of poiLayer.features) {
      if (f.type !== 1 || !f.geom) continue;
      const k = anchorOf(f.tags);
      if (!k) continue;
      for (const ring of f.geom) {
        const p = ring && ring[0];
        if (!p) continue;
        const gx = tx * EXT + p.x, gy = ty * EXT + p.y;
        const id = `${k.kind}|${gx}|${gy}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ kind: k.kind, gx, gy, lx: p.x, ly: p.y, name: f.tags.name || '',
          geographicTraits: root.ZoneVariants ? root.ZoneVariants.geographyTraits(f.tags) : {},
          owned: p.x >= 0 && p.y >= 0 && p.x < EXT && p.y < EXT });
      }
    }
    return out;
  }

  // Merge, crowd and size the anchors — pure over the list, so any tile that
  // sees the same points gets the same survivors, q and R. Each kind is sorted
  // by key and scanned inside a gy band, so it is linear in practice.
  // `self` ({ ty, N }, optional): the observing tile's row and its own grid —
  // an anchor in that row measures with it (identical to cellsPerEdgeForTile
  // in the game; only a synthetic test tile's differs).
  function resolveAnchors(list, self) {
    const byKind = {};
    for (const a of list) (byKind[a.kind] || (byKind[a.kind] = [])).push(a);
    const out = [];
    for (const kind of Object.keys(ZONE_KINDS)) {
      const A = byKind[kind];
      if (!A || !A.length) continue;
      A.sort((a, b) => (a.gy - b.gy) || (a.gx - b.gx));
      for (const a of A) {
        const row = Math.floor(a.gy / EXT);
        a.upm = (self && self.N > 0 && row === self.ty) ? self.N * root.WorldGen.CELL_M / EXT : upmRow(row);
        a.W = Math.min(W_MAX_M, POI_BUFFER_UNITS * a.upm - R_EDGE_MAX_M - MERGE_M - WINDOW_MARGIN_M);
      }
      // Merge: dropped when an EARLIER key sits within MERGE_M.
      for (let i = 0; i < A.length; i++) {
        const a = A[i];
        const bandU = MERGE_M / a.upm;
        for (let j = i - 1; j >= 0 && a.gy - A[j].gy <= bandU; j--) {
          const b = A[j];
          if (keyLess(b, a) && Math.hypot(b.gx - a.gx, b.gy - a.gy) * a.upm < MERGE_M) { a.merged = true; break; }
        }
      }
      const S = A.filter((a) => !a.merged);
      // q over the surviving same-kind anchors inside the window.
      for (let i = 0; i < S.length; i++) {
        const a = S[i];
        const bandU = a.W / a.upm;
        let q = 0;
        for (let j = i - 1; j >= 0 && a.gy - S[j].gy <= bandU; j--) {
          const d = Math.hypot(S[j].gx - a.gx, S[j].gy - a.gy) * a.upm;
          if (d < a.W) q += 1 - d / a.W;
        }
        for (let j = i + 1; j < S.length && S[j].gy - a.gy <= bandU; j++) {
          const d = Math.hypot(S[j].gx - a.gx, S[j].gy - a.gy) * a.upm;
          if (d < a.W) q += 1 - d / a.W;
        }
        a.q = q;
        a.R = radiusFor(kind, q);
        a.key = anchorKey(a.gx, a.gy);
        a.code = ZONE_KINDS[kind].code;
        // A grove wears its park's CHARACTER (the key the park polygon and
        // its POI pad read).
        if (kind === 'grove' && root.BiomeProfiles) a.character = root.BiomeProfiles.parkCharacterAt(a.gx, a.gy);
        out.push(a);
      }
    }
    return out;
  }

  // ── The ragged edge ──────────────────────────────────────────────────────
  // 0..1 at a GLOBAL MVT point — the same number from either side of a seam.
  // util.js valueNoise2, the one plane-noise helper (the park flora patches
  // read it too, biome_profiles.js floraPatchMul).
  function edgeNoise(gx, gy) {
    return valueNoise2(gx / NOISE_UNITS, gy / NOISE_UNITS);
  }
  function edgeJitterFor(kind) { return ZONE_KINDS[kind]?.edgeJitter ?? EDGE_JITTER; }
  // The anchor's reach at a global point: fixed or bent by the kind's noise.
  function edgeAt(a, gx, gy) {
    const edge = a.R * (1 + edgeJitterFor(a.kind) * (2 * edgeNoise(gx, gy) - 1));
    // Beach encounters fit within a twenty-cell diameter, including jitter.
    const cap = ZONE_KINDS[a.kind]?.maxRadiusCells;
    return cap == null ? edge : Math.min(edge, cap * root.WorldGen.CELL_M);
  }
  // Does anchor `a` beat anchor `b` on a cell where both have strength byte s?
  function beats(a, b) {
    if (a.code !== b.code) return a.code > b.code;
    return keyLess(a, b);
  }

  // ── The field (a generator — rasterizeTileSteps drives it) ────────────────
  // Returns null when no anchor reaches the tile, else
  //   { anchors: [...], idx: Uint8Array(N*N) (0 = none, i+1 = anchors[i]),
  //     s: Uint8Array(N*N) (strength × 255) }
  function* fieldSteps(poiLayer, tx, ty, N) {
    const all = resolveAnchors(collectAnchors(poiLayer, tx, ty), { ty, N });
    yield 'zone anchors';
    if (!all.length) return null;
    const cellU = EXT / N;
    const ox = tx * EXT, oy = ty * EXT;
    const anchors = [];
    let idx = null, s = null;
    for (let k = 0; k < all.length; k++) {
      if ((k & 7) === 7) yield 'zone field';
      const a = all[k];
      // Keep the focal anchor without giving it circular terrain coverage.
      if (ZONE_KINDS[a.kind].influence === false) {
        // Neighbouring anchors join this tile only through their park polygon.
        if (!a.owned) continue;
        if (anchors.length >= MAX_FIELD_ANCHORS) break;
        anchors.push(a);
        if (!idx) { idx = new Uint8Array(N * N); s = new Uint8Array(N * N); }
        continue;
      }
      const lx = a.gx - ox, ly = a.gy - oy;
      const rU = a.R * (1 + edgeJitterFor(a.kind)) / a.upm;
      const x0 = Math.max(0, Math.floor((lx - rU) / cellU)), x1 = Math.min(N - 1, Math.floor((lx + rU) / cellU));
      const y0 = Math.max(0, Math.floor((ly - rU) / cellU)), y1 = Math.min(N - 1, Math.floor((ly + rU) / cellU));
      if (x0 > x1 || y0 > y1) continue;
      if (anchors.length >= MAX_FIELD_ANCHORS) break;
      if (!idx) { idx = new Uint8Array(N * N); s = new Uint8Array(N * N); }
      const slot = anchors.length + 1;
      let touched = false;
      for (let y = y0; y <= y1; y++) {
        const cyU = (y + 0.5) * cellU;
        for (let x = x0; x <= x1; x++) {
          const cxU = (x + 0.5) * cellU;
          const d = Math.hypot(cxU - lx, cyU - ly) * a.upm;
          if (d > a.R * (1 + edgeJitterFor(a.kind))) continue;
          const edge = edgeAt(a, ox + cxU, oy + cyU);
          if (d > edge) continue;
          const sv = Math.max(1, Math.round((1 - d / edge) * 255));
          const i = y * N + x;
          const cur = idx[i];
          if (cur && (sv < s[i] || (sv === s[i] && !beats(a, anchors[cur - 1])))) continue;
          idx[i] = slot; s[i] = sv;
          touched = true;
        }
      }
      // An anchor none of whose cells won takes no slot (nothing points at it).
      if (touched) anchors.push(a);
    }
    if (!anchors.length) return null;
    return { anchors, idx, s, reach: [], allAnchors: all };
  }
  function field(poiLayer, tx, ty, N) { return root.WorldGen.runSteps(fieldSteps(poiLayer, tx, ty, N)); }

  // ── The halo: lot + commercial ground under a Nexus takes its terrain ──────
  let _haloOver = null;
  function haloOver() {
    if (!_haloOver) {
      const T = root.WorldGen.T;
      _haloOver = new Set([T.RESIDENTIAL, T.COMMERCIAL, T.WASTELAND]);
    }
    return _haloOver;
  }
  // Legacy underlays use zero for untouched; new coverage paint also records
  // zero-valued GRASS explicitly in the optional presence mask.
  function landAt(grid, under, i) {
    return under && (under[i] || (under.present && under.present[i])) ? under[i] : grid[i];
  }
  function terrainOf(kind) { return root.WorldGen.T[ZONE_KINDS[kind].terrain]; }
  // Every Nexus terrain code (the enumerations elsewhere ask this).
  function zoneTerrains() { return Object.keys(ZONE_KINDS).map(terrainOf); }
  // Records what it painted over in fld.under (0 = untouched): the LAND's
  // class, for the one reader that is about the land and not its look —
  // the trap ground (traps.js isTrapGround: waste ground stays waste ground).
  function* haloSteps(fld, grid, N, pathUnder) {
    if (!fld || !fld.idx) return 0;
    const over = haloOver();
    const codes = fld.anchors.map((a) => terrainOf(a.kind));
    const under = fld.under = new Uint8Array(N * N);
    let n = 0;
    for (let y = 0; y < N; y++) {
      if ((y & 31) === 31) yield 'zone halo rows';
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        const a = fld.idx[i];
        if (!a || !over.has(grid[i])) continue;
        under[i] = grid[i];
        grid[i] = codes[a - 1];
        n++;
      }
    }
    // A footpath through the halo draws the Nexus's ground under its pebbles.
    if (pathUnder) {
      let k = 0;
      for (const key in pathUnder) {
        if ((++k & 511) === 0) yield 'zone halo paths';
        if (!over.has(pathUnder[key])) continue;
        const us = key.indexOf('_');
        const x = +key.slice(0, us), y = +key.slice(us + 1);
        if (!(x >= 0 && y >= 0 && x < N && y < N)) continue;
        const a = fld.idx[y * N + x];
        if (a) pathUnder[key] = codes[a - 1];
      }
    }
    return n;
  }

  // ── The park fringe (a generator — the end of rasterizeTileSteps) ─────────
  // ctx: { parks: [{ rings (tile-local MVT, buffer included), character,
  //        cemetery }], grid (final, Nexus halo already painted), N, tx, ty,
  //        field (the influence-zone field or null), pathUnder }
  // Rasterizes every park into a grid PADDED past the square (so a park in a
  // neighbour's buffer is seen), runs a two-pass distance transform carrying
  // the nearest park's label, then repaints the ragged band. Returns
  //   { field (ctx.field, or a stub { anchors: [], idx: null, s: null,
  //     reach: [], under } when the tile has no Nexus), edgeM (Float32Array
  //     N·N: metres from the nearest park's edge, 0 inside, Infinity past
  //     FRINGE_FILL_M), park (Uint16Array N·N: 1 + index into parks),
  //     parks, painted } — or null when there are no parks. edgeM / park are
  //     the dressing's work arrays, never stored on the entry.
  function fringeReach(gx, gy) {
    return FRINGE_M * (1 + FRINGE_JITTER * (2 * valueNoise2(gx / FRINGE_NOISE_UNITS, gy / FRINGE_NOISE_UNITS, FRINGE_NOISE_SALT) - 1));
  }
  function* fringeSteps(ctx) {
    const parks = ctx && ctx.parks;
    if (!parks || !parks.length) return null;
    const WG = root.WorldGen;
    const { grid, N, tx, ty } = ctx;
    const CELL_M = WG.CELL_M;
    const P = Math.ceil(FRINGE_FILL_M / CELL_M) + 1;
    const M = N + 2 * P;
    const mvtToCell = N / EXT;
    const lab = new Uint16Array(M * M);
    // Scanline fill, centre-sampled like worldgen's paintPolygonSteps; the
    // first park to claim a cell keeps it (feature order is the tile's).
    for (let k = 0; k < parks.length; k++) {
      yield 'park fringe raster';
      const polys = parks[k].rings.map((r) => r.map((p) => ({ x: p.x * mvtToCell, y: p.y * mvtToCell })));
      let minY = Infinity, maxY = -Infinity;
      for (const ring of polys) for (const p of ring) { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
      const y0 = Math.max(-P, Math.floor(minY)), y1 = Math.min(N + P - 1, Math.ceil(maxY));
      for (let y = y0; y <= y1; y++) {
        if (((y - y0) & 31) === 31) yield 'park fringe raster rows';
        const ys = y + 0.5, xs = [];
        for (const ring of polys) {
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const a = ring[j], b = ring[i];
            if ((a.y > ys) !== (b.y > ys)) xs.push(a.x + (ys - a.y) / (b.y - a.y) * (b.x - a.x));
          }
        }
        xs.sort((p, q) => p - q);
        const row = (y + P) * M;
        for (let q = 0; q + 1 < xs.length; q += 2) {
          const xa = Math.max(-P, Math.ceil(xs[q] - 0.5)), xb = Math.min(N + P - 1, Math.floor(xs[q + 1] - 0.5));
          for (let x = xa; x <= xb; x++) if (!lab[row + x + P]) lab[row + x + P] = k + 1;
        }
      }
    }
    // Two-pass (1, √2) distance transform in cells, carrying the label.
    const D = new Float32Array(M * M);
    for (let i = 0; i < M * M; i++) D[i] = lab[i] ? 0 : Infinity;
    const R2 = Math.SQRT2;
    for (let y = 0; y < M; y++) {
      if ((y & 31) === 31) yield 'park fringe distance';
      for (let x = 0; x < M; x++) {
        const i = y * M + x;
        if (!D[i]) continue;
        let d = D[i], l = lab[i], j;
        if (x > 0 && D[j = i - 1] + 1 < d) { d = D[j] + 1; l = lab[j]; }
        if (y > 0) {
          if (D[j = i - M] + 1 < d) { d = D[j] + 1; l = lab[j]; }
          if (x > 0 && D[j = i - M - 1] + R2 < d) { d = D[j] + R2; l = lab[j]; }
          if (x < M - 1 && D[j = i - M + 1] + R2 < d) { d = D[j] + R2; l = lab[j]; }
        }
        D[i] = d; lab[i] = l;
      }
    }
    for (let y = M - 1; y >= 0; y--) {
      if ((y & 31) === 31) yield 'park fringe distance';
      for (let x = M - 1; x >= 0; x--) {
        const i = y * M + x;
        if (!D[i]) continue;
        let d = D[i], l = lab[i], j;
        if (x < M - 1 && D[j = i + 1] + 1 < d) { d = D[j] + 1; l = lab[j]; }
        if (y < M - 1) {
          if (D[j = i + M] + 1 < d) { d = D[j] + 1; l = lab[j]; }
          if (x < M - 1 && D[j = i + M + 1] + R2 < d) { d = D[j] + R2; l = lab[j]; }
          if (x > 0 && D[j = i + M - 1] + R2 < d) { d = D[j] + R2; l = lab[j]; }
        }
        D[i] = d; lab[i] = l;
      }
    }
    // The square: metres from the nearest park's EDGE (a neighbour cell's
    // centre is half a cell past it), and the band.
    const fld = ctx.field || { anchors: [], idx: null, s: null, reach: [] };
    const under = fld.under || (fld.under = new Uint8Array(N * N));
    const over = haloOver();
    const T = WG.T;
    const edgeM = new Float32Array(N * N), park = new Uint16Array(N * N);
    const cellU = EXT / N;
    const bandAt = (i, ix, iy) => {
      const dm = edgeM[i];
      if (!(dm > 0) || !Number.isFinite(dm)) return 0;
      if (dm > fringeReach(tx * EXT + (ix + 0.5) * cellU, ty * EXT + (iy + 0.5) * cellU)) return 0;
      return parks[park[i] - 1].cemetery ? T.CHURCHYARD : T.GROVE;
    };
    let painted = 0;
    for (let iy = 0; iy < N; iy++) {
      if ((iy & 31) === 31) yield 'park fringe band';
      for (let ix = 0; ix < N; ix++) {
        const j = (iy + P) * M + ix + P, i = iy * N + ix;
        const dc = D[j];
        const dm = dc === 0 ? 0 : (dc - 0.5) * CELL_M;
        if (dm > FRINGE_FILL_M) { edgeM[i] = Infinity; continue; }
        edgeM[i] = dm; park[i] = lab[j];
        if (dm === 0 || !over.has(grid[i])) continue;
        const code = bandAt(i, ix, iy);
        if (!code) continue;
        under[i] = grid[i];
        grid[i] = code;
        painted++;
      }
    }
    // A footpath through the band draws the band's ground under its pebbles
    // (the Nexus's own ground keeps the halo's answer).
    const pathUnder = ctx.pathUnder;
    if (pathUnder && painted) {
      let k = 0;
      for (const key in pathUnder) {
        if ((++k & 511) === 0) yield 'park fringe paths';
        if (!over.has(pathUnder[key])) continue;
        const us = key.indexOf('_');
        const x = +key.slice(0, us), y = +key.slice(us + 1);
        if (!(x >= 0 && y >= 0 && x < N && y < N)) continue;
        const code = bandAt(y * N + x, x, y);
        if (code) pathUnder[key] = code;
      }
    }
    return { field: fld, edgeM, park, parks, painted };
  }

  // ── Reading the field at runtime (one Uint8 read) ─────────────────────────
  // { kind, s (0..1), anchor } or null. entry.zone is the rasterized field.
  function at(entry, ix, iy) {
    const f = entry && entry.zone;
    const N = entry && entry.cellsPerEdge;
    if (!f || !(N > 0) || ix < 0 || iy < 0 || ix >= N || iy >= N) return null;
    const i = iy * N + ix;
    const covered = f.coverage?.[i] && f.anchors[f.coverage[i] - 1];
    if (covered && ZONE_KINDS[covered.kind].influence === false) {
      return { kind: covered.kind, s: 1, anchor: covered };
    }
    const a = f.idx?.[i];
    if (!a) return null;
    const anchor = f.anchors[a - 1];
    return { kind: anchor.kind, s: f.s[i] / 255, anchor };
  }
  function inCore(z) { return !!z && z.s >= CORE_S; }
  // The anchor's point in a save's frame metres (tx·tileEdgeM + local).
  function anchorFrameM(anchor, tileEdgeM) {
    return { x: anchor.gx * tileEdgeM / EXT, y: anchor.gy * tileEdgeM / EXT };
  }
  // Does this headstone hold a one-off find? Off its own id — the world's.
  function headstoneHoards(id) {
    return hash01(String(id) + '#hoard') < HEADSTONE_HOARD_SHARE;
  }

  root.Zones = {
    POI_BUFFER_UNITS, W_MAX_M, R_MIN_M, R_MAX_M, MERGE_M, WINDOW_MARGIN_M, EDGE_JITTER, edgeJitterFor,
    NOISE_UNITS, CORE_S, MAX_FIELD_ANCHORS, ZONE_KINDS,
    SHRINE_SEAT_R, HEADSTONE_GHOST_P, HEADSTONE_HOARD_SHARE, HEADSTONE_CONTEXT, HEADSTONE_TIER,
    SHRINE_CONTEXT,
    FRINGE_M, FRINGE_JITTER, FRINGE_NOISE_UNITS, FRINGE_FILL_M, FRINGE_FILL_P,
    cellU01, fringeReach, fringeSteps,
    anchorOf, upmRow, windowM, radiusFor, anchorKey, collectAnchors, resolveAnchors,
    edgeNoise, edgeAt, fieldSteps, field, haloSteps, terrainOf, zoneTerrains, haloOver, landAt,
    at, inCore, anchorFrameM, headstoneHoards,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
