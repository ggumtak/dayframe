/**
 * Accent palettes the person can choose in 테마 및 화면. Only the accent family changes; every neutral, the danger red
 * and the four priority colours stay the same in every palette (src/theme/tokens.ts). Kept free of React Native so it
 * can be tested.
 *
 * - `accent` fills the one primary button, the FAB, checked boxes, the focus ring and progress data (habit cells and
 *   rings). Text on it is `onAccent` (src/theme/tokens.ts) at 4.5:1 or more in both modes.
 * - `accentText` is the accent as text and icons on the page: links, the selected tab, a selected chip's label and
 *   the small `eyebrow` names ("지금", weekdays). It is a touch deeper than the fill in the light mode and a touch
 *   lighter in the dark mode, so it reads as text.
 * - `accentSoft` is the background of a selected chip or row, and nothing else.
 *
 * 블루 is the default. Each accent is one clear hue in both modes: a deep fill with white on it in the light mode, a
 * light fill with the canvas colour on it in the dark mode. 모노 is the neutral ink itself.
 */

export type AccentId = 'blue' | 'indigo' | 'teal' | 'amber' | 'mono';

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

export const DEFAULT_ACCENT: AccentId = 'blue';

/** Names for the light/dark/system choice, shared by 테마 및 화면 and the 설정 row that summarises it. */
export const MODE_LABELS = { system: '시스템', light: '라이트', dark: '다크' } as const;

export type ThemeMode = keyof typeof MODE_LABELS;

/**
 * With nothing stored the app follows the phone's light/dark setting, like the native splash screen does, so the first
 * paint never flashes the other mode. A light or dark choice someone made is stored and kept.
 */
export const DEFAULT_MODE: ThemeMode = 'system';

/** Reads a stored light/dark/system choice; nothing stored (or anything unknown) is the system default. */
export function parseThemeMode(stored: string | null | undefined): ThemeMode {
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : DEFAULT_MODE;
}

export const ACCENTS: readonly AccentPalette[] = [
  {
    id: 'blue', label: '블루',
    light: { accent: '#3B66F0', accentText: '#2B53D6', accentSoft: '#EBF0FF' },
    dark: { accent: '#638CFF', accentText: '#82A4FF', accentSoft: '#1D2947' },
  },
  {
    id: 'indigo', label: '인디고',
    light: { accent: '#5850EC', accentText: '#463CD6', accentSoft: '#EEEDFD' },
    dark: { accent: '#8780FF', accentText: '#A39EFF', accentSoft: '#25224A' },
  },
  {
    id: 'teal', label: '민트',
    light: { accent: '#107E77', accentText: '#0C6B65', accentSoft: '#E2F4F2' },
    dark: { accent: '#4CD3C6', accentText: '#72E0D5', accentSoft: '#163333' },
  },
  {
    // The light fill is a step deeper than first drawn (#B5670B) so white on it reaches 4.5:1.
    id: 'amber', label: '앰버',
    light: { accent: '#AE6100', accentText: '#965307', accentSoft: '#FBF0DF' },
    dark: { accent: '#F4B844', accentText: '#F8CA6E', accentSoft: '#362A16' },
  },
  {
    // Monochrome: near-black ink in the light mode, near-white in the dark mode.
    id: 'mono', label: '모노',
    light: { accent: '#2C313C', accentText: '#1F232C', accentSoft: '#E8EAEF' },
    dark: { accent: '#D7DCE6', accentText: '#ECEFF5', accentSoft: '#2A2D36' },
  },
];

/**
 * Accents earlier versions offered. The 골드/세이지/블루(steel)/모노(ivory)/바이올렛 set of the paper-and-forest look, and
 * before it 보라, 슬레이트, 초록, 주황, 분홍: a stored choice of any of them reads back as 블루.
 */
export const RETIRED_ACCENTS: readonly string[] = ['gold', 'sage', 'steel', 'ivory', 'royal', 'purple', 'slate', 'green', 'orange', 'pink'];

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
