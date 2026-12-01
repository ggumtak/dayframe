/**
 * Accent palettes the person can choose in 외관. Only the accent family changes; every neutral and the danger
 * red stay the same in every palette (src/theme/tokens.ts). Kept free of React Native so it can be tested.
 *
 * - `accent` fills the one primary button, the FAB, checked boxes and progress data (habit cells and rings).
 *   Text on it is `onAccent` (src/theme/tokens.ts) at 4.5:1 or more in both modes.
 * - `accentText` is the accent as text and icons on the page: links, the selected tab, a selected chip's label and
 *   the small `eyebrow` names ("지금", weekdays). It is a touch deeper than the fill on paper and a touch lighter at
 *   night, so it reads as text.
 * - `accentSoft` is the background of a selected chip or row, and nothing else.
 *
 * Every accent is muted (low OKLCH chroma) so it sits in the 숲 밤 / 종이 look like a thin line of ink, not a signal
 * light. At night (밤) the fill is light with the page green as ink on it; on paper (종이) the fill is deep with
 * ivory on it. 골드 is the reference and the default; 세이지, 블루 and 모노 follow the same rules.
 *
 * 바이올렛 (`royal`) is kept from an earlier look so a stored choice still reads back as itself. It is the one
 * saturated accent; it meets every contrast rule but not the muted-chroma one.
 */

export type AccentId = 'gold' | 'sage' | 'steel' | 'ivory' | 'royal';

export interface AccentColors {
  accent: string;
  accentText: string;
  accentSoft: string;
}

export interface AccentPalette {
  id: AccentId;
  label: string;
  light: AccentColors;
  dark: AccentColors;
}

export const DEFAULT_ACCENT: AccentId = 'gold';

/** Names for the light/dark/system choice, shared by 외관 and the 설정 row that summarises it. */
export const MODE_LABELS = { system: '시스템', light: '라이트', dark: '다크' } as const;

export type ThemeMode = keyof typeof MODE_LABELS;

/** 밤 is the reference look (DESIGN.md), so a phone with nothing stored starts dark whatever the system says. */
export const DEFAULT_MODE: ThemeMode = 'dark';

/** Reads a stored light/dark/system choice; nothing stored (or anything unknown) is the dark default. */
export function parseThemeMode(stored: string | null | undefined): ThemeMode {
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : DEFAULT_MODE;
}

export const ACCENTS: readonly AccentPalette[] = [
  {
    id: 'gold', label: '골드',
    light: { accent: '#8A6A1E', accentText: '#7D5F17', accentSoft: '#F0E7D0' },
    dark: { accent: '#D2B676', accentText: '#D9C089', accentSoft: '#203A31' },
  },
  {
    id: 'sage', label: '세이지',
    light: { accent: '#4B694F', accentText: '#436147', accentSoft: '#E2EDE0' },
    dark: { accent: '#A3C5A7', accentText: '#B2D1B5', accentSoft: '#22392C' },
  },
  {
    id: 'steel', label: '블루',
    light: { accent: '#466175', accentText: '#3E596C', accentSoft: '#E0E9F0' },
    dark: { accent: '#A4BFD2', accentText: '#B6CEE0', accentSoft: '#20373C' },
  },
  {
    // Monochrome: deep-green ink on paper, ivory at night.
    id: 'ivory', label: '모노',
    light: { accent: '#223B33', accentText: '#223B33', accentSoft: '#DDEADF' },
    dark: { accent: '#E6DFCC', accentText: '#F7F0DB', accentSoft: '#283D36' },
  },
  {
    // Kept from an earlier look (see above); last, never the default.
    id: 'royal', label: '바이올렛',
    light: { accent: '#6133B4', accentText: '#4F249E', accentSoft: '#EAE2FA' },
    dark: { accent: '#B894FF', accentText: '#CEB4FF', accentSoft: '#2E2152' },
  },
];

/**
 * Accents earlier versions offered (파랑, 청록, 보라, 슬레이트, and before them 초록, 주황, 분홍). They belonged to the
 * old cool look; a stored choice of any of them reads back as 골드.
 */
export const RETIRED_ACCENTS: readonly string[] = ['blue', 'teal', 'purple', 'slate', 'green', 'orange', 'pink'];

const byId = new Map(ACCENTS.map((palette) => [palette.id, palette]));

export function isAccentId(value: unknown): value is AccentId {
  return typeof value === 'string' && byId.has(value as AccentId);
}

export function accentPalette(id: AccentId): AccentPalette {
  return byId.get(id) ?? byId.get(DEFAULT_ACCENT)!;
}

/** Reads a stored accent, falling back to the default for anything unknown or retired. */
export function parseAccent(stored: string | null | undefined): AccentId {
  return isAccentId(stored) ? stored : DEFAULT_ACCENT;
}
