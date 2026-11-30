"""Build the road hive atlas from the installed themed tilesets."""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
TILESETS = ROOT / 'extra_assets' / 'themed-tilesets'
FRAME = 96

# Each layer specifies a sheet, crop (left, top, right, bottom), horizontal
# centre, baseline and maximum size in the destination frame.
ELF = 'Medieval Elf Village'
GRAVEYARD = 'Undead Ruined Graveyard Town'
GOBLIN = 'Goblin Lair'
FRAMES = [
    [  # Briar Nursery
        (ELF, 1, (385, 1, 504, 192), 48, 95, (80, 94)),
        (ELF, 5, (2, 626, 45, 672), 69, 96, (22, 26)),
    ],
    [  # Cinder Kiln
        ('Medieval Blacksmith Forge', 1, (2, 0, 94, 145), 48, 95, (80, 87)),
    ],
    [  # Wayside Crypt
        (GRAVEYARD, 1, (592, 0, 656, 97), 45, 93, (73, 85)),
        (GRAVEYARD, 4, (673, 243, 720, 288), 74, 95, (23, 22)),
    ],
    [  # Goblin Stockade
        (GOBLIN, 2, (194, 391, 286, 479), 47, 91, (77, 79)),
        (GOBLIN, 2, (3, 217, 93, 286), 18, 95, (34, 27)),
        (GOBLIN, 2, (295, 387, 377, 479), 79, 85, (30, 39)),
        (GOBLIN, 1, (488, 410, 568, 478), 78, 95, (32, 28)),
    ],
    [  # Tollhouse Hideout
        ('Ruined Medieval Village', 1, (292, 5, 380, 90), 45, 94, (78, 81)),
        (GOBLIN, 2, (290, 122, 382, 190), 22, 96, (37, 28)),
        (GOBLIN, 2, (300, 604, 372, 665), 78, 95, (19, 15)),
    ],
]


def main():
    atlas = Image.new('RGBA', (FRAME * len(FRAMES), FRAME))
    for index, layers in enumerate(FRAMES):
        for pack, page, box, center, baseline, size in layers:
            with Image.open(TILESETS / pack / f'tile-B-{page:02}.png') as source:
                art = source.crop(box).convert('RGBA')
            art.thumbnail(size, Image.Resampling.NEAREST)
            atlas.alpha_composite(art, (index * FRAME + center - art.width // 2, baseline - art.height))
    atlas.save(ROOT / 'assets/Objects/Hives/road-hives.png', optimize=True)


if __name__ == '__main__':
    main()
