/**
 * Accent palettes for Dayframe Quest (Habitica-inspired RPG theme).
 * `royal` (아케인 퍼플) is the signature default; `gold`, `sage`, `steel`, and `ivory` remain selectable in 외관.
 * Kept free of React Native so contrast & palette invariants can be unit-tested directly.
 */

export type AccentId = 'royal' | 'gold' | 'sage' | 'steel' | 'ivory';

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

export const DEFAULT_ACCENT: AccentId = 'royal';

/** Names for the light/dark/system choice, shared by 외관 and the 설정 row that summarises it. */
export const MODE_LABELS = { system: '시스템', light: '라이트', dark: '다크' } as const;

export type ThemeMode = keyof typeof MODE_LABELS;

/** Dark Arcane Tavern is the default look when nothing is stored. */
export const DEFAULT_MODE: ThemeMode = 'dark';

/** Reads a stored light/dark/system choice; nothing stored (or anything unknown) is the dark default. */
export function parseThemeMode(stored: string | null | undefined): ThemeMode {
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : DEFAULT_MODE;
}

export const ACCENTS: readonly AccentPalette[] = [
  {
    // Habitica's iconic royal purple!
    id: 'royal', label: '아케인 퍼플',
    light: { accent: '#6133B4', accentText: '#4F249E', accentSoft: '#EAE2FA' },
    dark: { accent: '#B894FF', accentText: '#CEB4FF', accentSoft: '#2E2152' },
  },
  {
    id: 'gold', label: '황금 기사',
    light: { accent: '#8A6314', accentText: '#75530E', accentSoft: '#F6EBD2' },
    dark: { accent: '#F2C14E', accentText: '#F8D479', accentSoft: '#352A1E' },
  },
  {
    id: 'sage', label: '에메랄드',
    light: { accent: '#236F50', accentText: '#1A5E42', accentSoft: '#DEF2E9' },
    dark: { accent: '#6CE0AB', accentText: '#8CEBC0', accentSoft: '#1B3431' },
  },
  {
    id: 'steel', label: '사파이어',
    light: { accent: '#275D9E', accentText: '#1F4E87', accentSoft: '#E0ECFA' },
    dark: { accent: '#7DBBFF', accentText: '#9ECCFF', accentSoft: '#1D2D49' },
  },
  {
    id: 'ivory', label: '문라이트',
    light: { accent: '#352958', accentText: '#2A1F4A', accentSoft: '#E5DFF5' },
    dark: { accent: '#E5DEFA', accentText: '#F4F0FF', accentSoft: '#2E2647' },
  },
];

/**
 * Legacy accent IDs from earlier versions; any stored retired ID reads back as the Habitica default (`royal`).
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
