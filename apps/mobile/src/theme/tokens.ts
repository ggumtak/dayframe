// The colour tokens for Dayframe Quest (Habitica RPG × Pet Evolution × Boss Raid).
// Every UI colour comes from here; free of React Native so node:test checks every contrast pair.

import { type AccentColors, accentPalette, type AccentId } from '../features/settings/palettes.ts';

import { mixHex } from './color.ts';

const lightBase = {
  // Habitica Crisp Day: soft lavender-parchment page with deep plum ink and iconic purple header.
  background: '#F3F0FA',
  surface: '#FAF8FF',
  /** Elevated sheets, toasts and floating chrome. */
  surfaceElevated: '#FEFDFF',
  /** Inputs, neutral chips and secondary buttons, pressed rows, empty progress cells. */
  surfaceMuted: '#E6E0F4',
  /** Hairlines and dividers. */
  border: '#D5CCE8',
  /** Unchecked checkbox rings, switches off, input outlines: >= 3:1 on every page tone. */
  control: '#695D89',
  /** Titles, task titles, priority marks. */
  text: '#19122E',
  /** Meta: time, duration, repeat, group headings; icons next to body text. */
  textMuted: '#423763',
  /** Counts, tags, placeholders, timestamps, completed items. */
  textFaint: '#5A4F7C',
  /** Text and icons on an `accent` fill. */
  onAccent: '#FEFDFF',
  /** Overdue dates, bad habits, destructive actions. */
  danger: '#B82537',
  /** Text and icons on a `danger` fill. */
  onDanger: '#FEFDFF',
  overlay: 'rgba(20, 14, 38, 0.45)',
  shadow: '#19122E',

  // Habitica RPG HUD & gamification semantic tokens
  rpgHeader: '#432874',
  rpgHeaderAlt: '#5B34A2',
  rpgHeaderBorder: '#7448C7',
  rpgHeaderText: '#FEFDFF',
  rpgHeaderMuted: '#DDD0F7',
  rpgHeaderHp: '#FF7075',
  rpgHeaderXp: '#FFC940',
  rpgHeaderMp: '#64B8FF',
  rpgHeaderGold: '#FFD654',
  rpgHeaderGem: '#4BF0D1',
  hp: '#D93848',
  hpSoft: '#FCE4E7',
  xp: '#B86A00',
  xpSoft: '#FCF0D8',
  mp: '#1A6FD1',
  mpSoft: '#E2EFFD',
  gold: '#A36500',
  goldSoft: '#FBF0D4',
  gem: '#0D8577',
  gemSoft: '#DCF5F1',
  combo: '#C84B08',
  comboSoft: '#FEECE0',
  success: '#148249',
  successSoft: '#DEF5E9',
  boss: '#B82058',
  bossSoft: '#FCE3EC',
  rarityCommon: '#5F5678',
  rarityRare: '#1A6FD1',
  rarityEpic: '#6E32D6',
  rarityLegend: '#A36500',
};

export type BaseColors = typeof lightBase;

const darkBase: BaseColors = {
  // Habitica Arcane Midnight Tavern (default): deep royal indigo-plum with warm starlight ink.
  background: '#130F21',
  surface: '#1C1630',
  surfaceElevated: '#261E41',
  surfaceMuted: '#2F264F',
  border: '#3F3468',
  control: '#968AC0',
  text: '#F6F3FF',
  textMuted: '#C3B9E0',
  textFaint: '#A196C4',
  onAccent: '#130F21',
  danger: '#FF8A90',
  onDanger: '#130F21',
  overlay: 'rgba(8, 5, 16, 0.68)',
  shadow: '#000000',

  // Habitica RPG HUD & gamification semantic tokens
  rpgHeader: '#392066',
  rpgHeaderAlt: '#4F2D8C',
  rpgHeaderBorder: '#6940B3',
  rpgHeaderText: '#FAF8FF',
  rpgHeaderMuted: '#D6C8F7',
  rpgHeaderHp: '#FF7075',
  rpgHeaderXp: '#FFC940',
  rpgHeaderMp: '#64B8FF',
  rpgHeaderGold: '#FFD654',
  rpgHeaderGem: '#4BF0D1',
  hp: '#FF6B70',
  hpSoft: '#3B1E2E',
  xp: '#FFC238',
  xpSoft: '#3A2D1C',
  mp: '#5BB0FF',
  mpSoft: '#1B2F4D',
  gold: '#FFD44D',
  goldSoft: '#3A2F18',
  gem: '#40EBCA',
  gemSoft: '#173738',
  combo: '#FF9248',
  comboSoft: '#3D241B',
  success: '#4FE38E',
  successSoft: '#19382B',
  boss: '#FF6699',
  bossSoft: '#3D1B30',
  rarityCommon: '#B3AACF',
  rarityRare: '#66BBFF',
  rarityEpic: '#C78FFF',
  rarityLegend: '#FFD44D',
};

export interface Colors extends BaseColors, AccentColors {
  /** Sequential progress ramp (habit cells, year view): light, medium and full accent over the surface. */
  accentRamp: readonly [string, string, string];
}

export function buildColors(isDark: boolean, accent: AccentColors): Colors {
  const base = isDark ? darkBase : lightBase;
  return {
    ...base,
    ...accent,
    accentRamp: [mixHex(base.surface, accent.accent, 0.24), mixHex(base.surface, accent.accent, 0.52), accent.accent],
  };
}

/** The colours for a mode and accent; the same frozen object for the same pair, so consumers can memo on it. */
const cache = new Map<string, Colors>();
export function colorsFor(isDark: boolean, accent: AccentId): Colors {
  const key = (isDark ? 'dark:' : 'light:') + accent;
  let colors = cache.get(key);
  if (!colors) {
    colors = Object.freeze(buildColors(isDark, accentPalette(accent)[isDark ? 'dark' : 'light']));
    cache.set(key, colors);
  }
  return colors;
}

export const BASES = { light: lightBase, dark: darkBase } as const;
