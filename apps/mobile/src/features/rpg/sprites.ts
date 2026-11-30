// Crisp 12x12 / 16x16 pixel-art SVG sprite definitions for Dayframe Quest.
// Allow-listed in src/theme/colorBudget.ts so pixel sprites can render authentic Habitica-style RPG palettes.

import type { EquipmentSlot, PetSpeciesId, PotionId, RpgClassId } from './catalog';

export interface PixelRect {
  x: number;
  y: number;
  w?: number;
  h?: number;
  fill: string;
}

export interface PotionPalette {
  body: string;
  shade: string;
  highlight: string;
  accent: string;
  glow: string;
}

export const POTION_PALETTES: Record<PotionId, PotionPalette> = {
  base: { body: '#B78C64', shade: '#805B3B', highlight: '#E5C7A3', accent: '#FFF2DC', glow: '#D9A76C' },
  emerald: { body: '#2ECC71', shade: '#1B8749', highlight: '#8CF2B5', accent: '#E8FFF2', glow: '#38E8C6' },
  sakura: { body: '#FF8FB8', shade: '#C95484', highlight: '#FFD1E3', accent: '#FFF5F9', glow: '#FF6B9D' },
  ember: { body: '#FF6B35', shade: '#B83314', highlight: '#FFB463', accent: '#FFF1B8', glow: '#FF922B' },
  galaxy: { body: '#7C4DFF', shade: '#3E208F', highlight: '#C2A6FF', accent: '#72F1E8', glow: '#B388FF' },
  golden: { body: '#FFD043', shade: '#C2820A', highlight: '#FFF0A6', accent: '#FFFFFF', glow: '#FFE066' },
};

export const CLASS_PALETTES: Record<RpgClassId, { primary: string; secondary: string; cape: string }> = {
  warrior: { primary: '#D94854', secondary: '#F5B841', cape: '#8C1D35' },
  mage: { primary: '#7B42F6', secondary: '#4DA6FF', cape: '#432874' },
  rogue: { primary: '#20B486', secondary: '#FFD043', cape: '#1A4B45' },
  healer: { primary: '#34C77B', secondary: '#FFE58F', cape: '#1D6B4A' },
};

export const BACKDROP_THEMES: Record<string, { skyTop: string; skyBot: string; ground: string; stars: string }> = {
  b_tavern: { skyTop: '#2E1A54', skyBot: '#4A2B80', ground: '#24143D', stars: '#FFE082' },
  b_forest: { skyTop: '#163832', skyBot: '#255C4F', ground: '#143326', stars: '#A7F3D0' },
  b_castle: { skyTop: '#2D4A8C', skyBot: '#6B5CA5', ground: '#3B2F63', stars: '#FFD043' },
  b_cosmos: { skyTop: '#130A2A', skyBot: '#3A1C71', ground: '#1F1042', stars: '#72F1E8' },
};

/** Parses a compact ASCII pixel grid into merged horizontal rectangles for fast SVG rendering. */
export function gridToRects(rows: readonly string[], palette: Record<string, string>): PixelRect[] {
  const rects: PixelRect[] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      const fill = palette[ch];
      if (!fill) {
        x += 1;
        continue;
      }
      let w = 1;
      while (x + w < row.length && row[x + w] === ch) w += 1;
      rects.push({ x, y, w, h: 1, fill });
      x += w;
    }
  }
  return rects;
}

const PET_GRIDS: Record<PetSpeciesId, readonly string[]> = {
  wolf: [
    '..S....S....',
    '.SBB..BBS...',
    '.SBBBBBBBS..',
    '.BBBBHBBBB..',
    '.BBKBBBKBB..',
    '.BBAAAAABB..',
    '..BAAAAAB.S.',
    '.SBBBBBBBS..',
    '.SBBBBBBBS..',
    '..SBB.BBS...',
    '..SS...SS...',
    '............',
  ],
  dragon: [
    '.A......A...',
    '..S....S....',
    '.SBBBBBBBS..',
    'ASBKBHBBKSA.',
    'ASBBBBBBBSA.',
    '..BAAAAAB...',
    '.SBBBBBBBS..',
    'ASBBBBBBBSA.',
    '.SBBBBBBBS..',
    '..SB..BS....',
    '..AA..AA....',
    '............',
  ],
  fox: [
    '.S......S...',
    '.SB....BS...',
    '.SBB..BBS...',
    '.SBBBBBBBS..',
    '.BBKBBBKBB..',
    '.BAAAAAAAB..',
    '..BAAAAAB.H.',
    '..SBBBBBSBH.',
    '..SBBBBBSH..',
    '..SB..BS....',
    '..SS..SS....',
    '............',
  ],
  cat: [
    '..S....S....',
    '..SB..BS....',
    '..SBBBBS....',
    '.SBBBBBBBS..',
    '.BBKBBBKBB..',
    '.BBBBABBBB..',
    '..SBBBBBS.S.',
    '..SBBBBBS.B.',
    '..SBBBBBSS..',
    '...SB.BS....',
    '...AA.AA....',
    '............',
  ],
  panda: [
    '.SS....SS...',
    '.SS....SS...',
    '..AAAAAA....',
    '.AAKAAKAA...',
    '.AAKAAKAA...',
    '.AAAAAAAA...',
    '.SSBBBBSS...',
    '.SBBBBBBBS..',
    '..SBBBBBS...',
    '..SS...SS...',
    '..SS...SS...',
    '............',
  ],
  owl: [
    '..A....A....',
    '..SBBBBS....',
    '.SBBBBBBBS..',
    '.BAKAABAKB..',
    '.BAAAAAAAB..',
    '.SBBBABBBS..',
    '.SBBAAABBS..',
    '.SBBAAABBS..',
    '..SBBBBBS...',
    '...AA.AA....',
    '............',
    '............',
  ],
  unicorn: [
    '.....A......',
    '....AA......',
    '...SBBHS....',
    '..SBBBBBS...',
    '..BBKBBHB...',
    '..BAAAAAB...',
    '.HSBBBBBBBS.',
    '.HSBBBBBBBS.',
    '..SBBBBBBBS.',
    '..SB....BS..',
    '..AA....AA..',
    '............',
  ],
  slime: [
    '............',
    '....HHHH....',
    '..HHBBBBHH..',
    '.HBBBBBBBBH.',
    '.BBHBBBBBBB.',
    '.BBKBBBBKBB.',
    '.BBBBBBBBBB.',
    '.SBBBBBBBS..',
    '.SSBBBBBBSS.',
    '..SSSSSSSS..',
    '............',
    '............',
  ],
};

export function petSpriteRects(species: PetSpeciesId, potion: PotionId, stage: 0 | 1 | 2 | 3): PixelRect[] {
  const pal = POTION_PALETTES[potion] ?? POTION_PALETTES.base;
  const base = gridToRects(PET_GRIDS[species] ?? PET_GRIDS.fox, {
    B: pal.body,
    S: pal.shade,
    H: pal.highlight,
    A: pal.accent,
    K: '#1B1430',
  });
  // Stage 2 (adult) adds a bright aura crown pixel; Stage 3 (legendary mount) adds golden saddle & sparkles!
  if (stage === 2) {
    base.push({ x: 5, y: 0, w: 2, h: 1, fill: pal.glow });
  } else if (stage === 3) {
    base.push(
      { x: 4, y: 0, w: 4, h: 1, fill: '#FFD043' },
      { x: 5, y: 6, w: 3, h: 2, fill: '#FFD043' },
      { x: 0, y: 2, w: 1, h: 1, fill: '#FFF0A6' },
      { x: 11, y: 2, w: 1, h: 1, fill: '#FFF0A6' },
      { x: 11, y: 8, w: 1, h: 1, fill: pal.glow },
    );
  }
  return base;
}

const BOSS_GRIDS: readonly (readonly string[])[] = [
  // 0: Slime King (crowned royal blob)
  [
    '....G.G.G.......',
    '....GGGGG.......',
    '...PBBBBBP......',
    '..BBBBBBBBB.....',
    '.BBHBBBBBBBS....',
    '.BBWBBBBBWBS....',
    '.BBKBBBBBKBS....',
    '.BBBBBBBBBBBS...',
    '.BBBKKKKKBBBS...',
    '.SBBBBBBBBBSS...',
    '..SSSSSSSSSS....',
    '................',
  ],
  // 1: Shorts Goblin (wicked horned imp)
  [
    '..A........A....',
    '.AA..BBBB..AA...',
    '..SBBBBBBBBS....',
    '..BBWBBBBWBB....',
    '..BBKBBBBKBB....',
    '...BBKKKKBB.....',
    '..PBBBBBBBBP....',
    '.PPBGGGGGGBPP...',
    '..SBBBBBBBBS....',
    '...SB....BS.....',
    '...SS....SS.....',
    '................',
  ],
  // 2: Bed Turtle (armored shell beast)
  [
    '....PPPPPP......',
    '..PPGGGGGGPP....',
    '.PGBBBBBBBBGP...',
    '.PGBBGGGGGBGP...',
    'BBBPPPPPPPPBB...',
    'BWKBBBBBBBBBS...',
    'BBBBBBBBBBBSS...',
    '.SBBBBBBBBBS....',
    '..SS..SS..SS....',
    '..AA..AA..AA....',
    '................',
    '................',
  ],
  // 3: Distraction Hydra (twin-headed monster)
  [
    '.AA........AA...',
    'BBBB......BBBB..',
    'BWKB......BKWB..',
    'BBBB......BBBB..',
    '.SBB......BBS...',
    '..SBBBBBBBBS....',
    '.PBBBBBBBBBBP...',
    '.PBBGGGGGGGBP...',
    '..SBBBBBBBBS....',
    '...SBB..BBS.....',
    '...AA....AA.....',
    '................',
  ],
  // 4: Midnight Flame Dragon
  [
    '.G..A....A..G...',
    'GG.SBB..BBS.GG..',
    'G.SBBBBBBBBS.G..',
    '.SBBWBBBBWBBS...',
    '.SBBKBBBBKBBS...',
    '..SBGGGGGGSB....',
    'PPBBBBBBBBBBPP..',
    'PPBBBBBBBBBBPP..',
    '.P.SBBBBBBBS.P..',
    '...SBB..BBS.....',
    '...GG....GG.....',
    '................',
  ],
];

const BOSS_PALETTES: readonly { B: string; S: string; P: string; G: string; A: string; H: string }[] = [
  { B: '#8B5CF6', S: '#4C1D95', P: '#C084FC', G: '#FFD043', A: '#FF5D8F', H: '#DDD6FE' },
  { B: '#22C55E', S: '#14532D', P: '#EF4444', G: '#FFD043', A: '#FCA5A5', H: '#BBF7D0' },
  { B: '#38BDF8', S: '#0C4A6E', P: '#6366F1', G: '#F59E0B', A: '#E0F2FE', H: '#BAE6FD' },
  { B: '#EC4899', S: '#831843', P: '#A855F7', G: '#38E8C6', A: '#FDE047', H: '#FBCFE8' },
  { B: '#EF4444', S: '#7F1D1D', P: '#F97316', G: '#FFD043', A: '#FEF08A', H: '#FECACA' },
];

export function bossSpriteRects(bossIndex: number): PixelRect[] {
  const grid = BOSS_GRIDS[bossIndex % BOSS_GRIDS.length];
  const pal = BOSS_PALETTES[bossIndex % BOSS_PALETTES.length];
  return gridToRects(grid, {
    ...pal,
    W: '#FFFFFF',
    K: '#141022',
  });
}

/** Builds a layered 16x16 Habitica-style Hero pixel avatar that visibly changes with equipped gear! */
export function heroSpriteRects(classId: RpgClassId, equipped: Record<EquipmentSlot, string>): PixelRect[] {
  const cls = CLASS_PALETTES[classId] ?? CLASS_PALETTES.warrior;

  const armorColor: Record<string, { body: string; trim: string }> = {
    a_tunic: { body: cls.primary, trim: cls.secondary },
    a_leather: { body: '#9C6644', trim: '#DDB892' },
    a_royal_robe: { body: '#6D28D9', trim: '#F5B841' },
    a_knight_plate: { body: '#CBD5E1', trim: '#38BDF8' },
    a_astral_cloak: { body: '#312E81', trim: '#72F1E8' },
  };
  const arm = armorColor[equipped.armor] ?? armorColor.a_tunic;

  const rects: PixelRect[] = [];

  // Cape behind
  rects.push({ x: 4, y: 8, w: 8, h: 6, fill: cls.cape });

  // Head & skin
  rects.push(
    { x: 5, y: 3, w: 6, h: 5, fill: '#FFD5B4' },
    { x: 6, y: 5, w: 1, h: 1, fill: '#1B1430' },
    { x: 9, y: 5, w: 1, h: 1, fill: '#1B1430' },
    { x: 7, y: 6, w: 2, h: 1, fill: '#E07A5F' },
  );

  // Hair / Headgear
  if (equipped.head === 'h_wizard_hat') {
    rects.push(
      { x: 7, y: 0, w: 2, h: 1, fill: '#6133B4' },
      { x: 6, y: 1, w: 4, h: 1, fill: '#6133B4' },
      { x: 5, y: 2, w: 6, h: 1, fill: '#7C4DFF' },
      { x: 3, y: 3, w: 10, h: 1, fill: '#FFD043' },
    );
  } else if (equipped.head === 'h_valkyrie_helm') {
    rects.push(
      { x: 3, y: 1, w: 2, h: 2, fill: '#F8FAFC' },
      { x: 11, y: 1, w: 2, h: 2, fill: '#F8FAFC' },
      { x: 5, y: 2, w: 6, h: 2, fill: '#FFD043' },
      { x: 7, y: 1, w: 2, h: 1, fill: '#FF6165' },
    );
  } else if (equipped.head === 'h_star_crown') {
    rects.push(
      { x: 5, y: 1, w: 1, h: 2, fill: '#FFD043' },
      { x: 7, y: 0, w: 2, h: 3, fill: '#FFD043' },
      { x: 10, y: 1, w: 1, h: 2, fill: '#FFD043' },
      { x: 5, y: 2, w: 6, h: 1, fill: '#72F1E8' },
      { x: 5, y: 3, w: 6, h: 1, fill: '#4A316E' },
    );
  } else if (equipped.head === 'h_bandana') {
    rects.push(
      { x: 5, y: 2, w: 6, h: 1, fill: '#4A316E' },
      { x: 4, y: 3, w: 8, h: 1, fill: '#FF6165' },
      { x: 12, y: 3, w: 1, h: 2, fill: '#FF6165' },
    );
  } else {
    rects.push(
      { x: 5, y: 2, w: 6, h: 2, fill: '#3B2559' },
      { x: 4, y: 3, w: 1, h: 2, fill: '#3B2559' },
      { x: 11, y: 3, w: 1, h: 2, fill: '#3B2559' },
    );
  }

  // Torso / Armor
  rects.push(
    { x: 5, y: 8, w: 6, h: 5, fill: arm.body },
    { x: 5, y: 10, w: 6, h: 1, fill: arm.trim },
    { x: 7, y: 9, w: 2, h: 1, fill: arm.trim },
    // Arms
    { x: 4, y: 8, w: 1, h: 4, fill: arm.body },
    { x: 11, y: 8, w: 1, h: 4, fill: arm.body },
    // Boots
    { x: 5, y: 13, w: 2, h: 2, fill: '#33294A' },
    { x: 9, y: 13, w: 2, h: 2, fill: '#33294A' },
  );

  // Weapon (right hand -> x=12..14)
  if (equipped.weapon === 'w_amethyst_staff') {
    rects.push(
      { x: 13, y: 3, w: 1, h: 10, fill: '#A47148' },
      { x: 12, y: 2, w: 3, h: 2, fill: '#C084FC' },
      { x: 13, y: 2, w: 1, h: 1, fill: '#72F1E8' },
    );
  } else if (equipped.weapon === 'w_twin_daggers') {
    rects.push(
      { x: 12, y: 7, w: 1, h: 4, fill: '#FFD043' },
      { x: 13, y: 6, w: 1, h: 2, fill: '#FFF0A6' },
      { x: 2, y: 8, w: 1, h: 3, fill: '#FFD043' },
    );
  } else if (equipped.weapon === 'w_sun_greatsword') {
    rects.push(
      { x: 13, y: 2, w: 2, h: 8, fill: '#FF9F1C' },
      { x: 13, y: 2, w: 1, h: 7, fill: '#FFF0A6' },
      { x: 12, y: 10, w: 4, h: 1, fill: '#FFD043' },
      { x: 13, y: 11, w: 1, h: 2, fill: '#7F4F24' },
    );
  } else if (equipped.weapon === 'w_chronos_blade') {
    rects.push(
      { x: 13, y: 1, w: 2, h: 9, fill: '#72F1E8' },
      { x: 14, y: 1, w: 1, h: 8, fill: '#FFFFFF' },
      { x: 12, y: 10, w: 4, h: 1, fill: '#FFD043' },
      { x: 13, y: 11, w: 1, h: 2, fill: '#7C4DFF' },
    );
  } else if (equipped.weapon === 'w_iron_blade') {
    rects.push(
      { x: 13, y: 4, w: 1, h: 6, fill: '#E2E8F0' },
      { x: 12, y: 10, w: 3, h: 1, fill: '#94A3B8' },
      { x: 13, y: 11, w: 1, h: 2, fill: '#7F4F24' },
    );
  } else {
    rects.push(
      { x: 13, y: 5, w: 1, h: 5, fill: '#C89B6E' },
      { x: 12, y: 10, w: 3, h: 1, fill: '#8C5E3C' },
      { x: 13, y: 11, w: 1, h: 2, fill: '#6F4528' },
    );
  }

  // Shield / Offhand (left hand -> x=1..3)
  if (equipped.shield === 's_buckler') {
    rects.push(
      { x: 1, y: 8, w: 3, h: 4, fill: '#A47148' },
      { x: 2, y: 9, w: 1, h: 2, fill: '#E2E8F0' },
    );
  } else if (equipped.shield === 's_grimoire') {
    rects.push(
      { x: 1, y: 8, w: 3, h: 4, fill: '#7C4DFF' },
      { x: 2, y: 9, w: 1, h: 2, fill: '#FFD043' },
    );
  } else if (equipped.shield === 's_aegis') {
    rects.push(
      { x: 1, y: 7, w: 3, h: 5, fill: '#FFD043' },
      { x: 2, y: 8, w: 1, h: 3, fill: '#4DA6FF' },
    );
  } else if (equipped.shield === 's_dragon_orb') {
    rects.push(
      { x: 1, y: 8, w: 3, h: 3, fill: '#FF5D8F' },
      { x: 2, y: 8, w: 1, h: 1, fill: '#FFFFFF' },
    );
  }

  return rects;
}

export function eggSpriteRects(species: PetSpeciesId): PixelRect[] {
  const spotColor: Record<PetSpeciesId, string> = {
    wolf: '#94A3B8',
    cat: '#F59E0B',
    fox: '#FB923C',
    slime: '#38BDF8',
    panda: '#1E293B',
    owl: '#A78BFA',
    dragon: '#EF4444',
    unicorn: '#EC4899',
  };
  const grid = [
    '....SSSS....',
    '...SBBBBSS..',
    '..SBHBBBBBS.',
    '..SBPPBBBBBS',
    '.SBBBBBBPPBS',
    '.SBPPBBBBBB.',
    '.SBBBBBBBBB.',
    '..SBBBBBBBS.',
    '..SSBBBBBSS.',
    '....SSSSS...',
  ];
  return gridToRects(grid, {
    S: '#432874',
    B: '#FAF5FF',
    H: '#FFFFFF',
    P: spotColor[species] ?? '#A855F7',
  });
}

export function chestSpriteRects(open: boolean, rarity: 'common' | 'rare' | 'epic' | 'legendary'): PixelRect[] {
  const trim = rarity === 'legendary' ? '#FFD043' : rarity === 'epic' ? '#C084FC' : rarity === 'rare' ? '#4DA6FF' : '#C89B6E';
  const body = rarity === 'legendary' ? '#92400E' : rarity === 'epic' ? '#4C1D95' : rarity === 'rare' ? '#1E3A8A' : '#78350F';
  const grid = open
    ? [
        '....GGGG....',
        '..GTTTTTTG..',
        '.TBBBBBBBBT.',
        '.TTTTTTTTTT.',
        '.TGGGGGGGGT.',
        '.TBBTTTBBBT.',
        '.TBBBBBBBBT.',
        '.TBBBBBBBBT.',
        '..TTTTTTTT..',
      ]
    : [
        '............',
        '..TTTTTTTT..',
        '.TBBBBBBBBT.',
        '.TBBBBBBBBT.',
        '.TTTTTTTTTT.',
        '.TBBTGGTBBT.',
        '.TBBBBBBBBT.',
        '.TBBBBBBBBT.',
        '..TTTTTTTT..',
      ];
  return gridToRects(grid, {
    T: trim,
    B: body,
    G: '#FFF0A6',
  });
}
