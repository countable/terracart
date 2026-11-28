# Utility icon sources

- `TrapDisarmKit.png`: unchanged `db32_rpg_items/scissors.png` from the local asset library; 16×16 metal cutters with red handles.
- `MagicTrap.png`: exported from `makeSprungTrapTexture` in `src/textures.js`, resized to 16×16 with nearest-neighbor sampling, then blended at 50% with `Lighting.KINDS.magic_trap.colour` while lifting metal highlights 1.65× and preserving dark recesses. Rebuild with `node tools/export_trap_icon.js` (Chromium and playwright-core required). The carried icon shows the jaws; a placed magic trap intentionally remains the existing discreet ground mark and glow.
- `MagicHammer.png`: cell (4, 17) of `../RPG icons/Extras/16x16_RPG_Pack_v3.0_packed_no_background.png` (the glowing magic-weapon row's hammer), cropped with ImageMagick to a 16×16 RGBA PNG. The Magic Hammer item (items.js `magic_hammer`, houses.js `HAMMER_ID`).
- `guild_blacksmith.png`, `guild_market.png`, `guild_trader.png`: heraldic crests from `../RPG icons/Extras/16x16_RPG_Pack_v3.0_packed_no_background.png` (zero-based cells (33, 20) red, (34, 19) green, (34, 20) blue) with each guild's emblem stamped on the field: a hammer, a coin, exchanging arrows. Rebuild with `python3 tools/export_guild_badges.py` (requires Pillow).
- `GripPotion.png`: frame 12 of `Potions.png` (the round sparkling flask) with its saturated reds hue-shifted to the Rust totem's light (`0xff8c2a`, shrines.js `rust_totem`). The Potion of Grip (items.js `grip_potion`). Rebuild with `python3 tools/export_grip_potion_icon.py` (requires Pillow).
- `Wands.png`: a 7-cell strip (112×16) of unchanged cells from `../RPG icons/Extras/16x16_RPG_Pack_v3.0_packed_no_background.png` (extra_assets/inactive): zero-based (27, 10) leafy vine wand — Grass, (25, 1) teal-tipped — Wind, (24, 10) violet swirl — Fear, (25, 0) ember-tipped — Fireballs, (25, 5) dark square head — Bones, (27, 12) pale spiral — Wraith, (25, 6) pale blue star — Moonbeam. Frame order is items.js `WAND_SPEC` `frame`.
- `SerpentIdol.png`: cell (39, 13) of `../RPG icons/Extras/16x16_RPG_Pack_v3.0_packed_no_background.png` (the slate coiled serpent), cropped unchanged to a 16×16 RGBA PNG. The Serpent Idol (items.js `serpent_idol`).
- `MoonbeamScroll.png`: `ThunderScroll.png`'s parchment with the bolt wiped back to blank page and a gold crescent throwing a pale blue beam stamped on it. The Scroll of Moonbeam (items.js `moonbeam_scroll`). Rebuild with `python3 tools/export_moonbeam_scroll_icon.py` (requires Pillow).

## Lantern

`Lantern.png` is the handled oil lantern from
`extra_assets/themed-tilesets/Medieval Furniture/tile-B-01.png`,
source box `[624, 624, 48, 48]`. The unmodified crop is retained as
`source/lantern-48.png`; the runtime icon is a nearest-neighbor resize to
16×16. Its saved item id remains `evertorch`.

- `commerce_key.png`: existing spare key art from `docs/art/proposal-art/round2/commercial_uncommon_key4.png`, reused unchanged for the Key of Commerce.
