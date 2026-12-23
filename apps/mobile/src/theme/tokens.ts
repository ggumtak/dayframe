// The colour tokens: every colour the app draws comes from here (DESIGN.md at the repository root). Free of React
// Native so node:test can check every pair for contrast.
//
// Look: neutral light grey (light) or cool charcoal (dark) surfaces, one accent (blue by default) and a small set of
// semantic colours: the four priority colours (high red, medium amber, low blue, none grey; plus the matrix's fourth
// quadrant green) and the overdue/destructive red. Every other colour is a low-chroma cool neutral (OKLCH hue
// 255–290°); hierarchy comes from text, textMuted and textFaint plus size and weight, not from hue. Cards (`surface`)
// sit on a slightly deeper canvas (`background`). The two modes are tuned separately, never inverted copies.

import { type AccentColors, accentPalette, type AccentId } from '../features/settings/palettes.ts';

import { mixHex } from './color.ts';

// Ailey's illustration keeps the same warm fur and lilac ear clip on both surfaces.
export const bunnyColors = {
  crown: '#fffef7',
  fur: '#fff4e5',
  chin: '#ffdbbf',
  outline: '#79453c',
  innerEar: '#ffabac',
  blush: '#ff9c9d',
  eyes: '#482a30',
  glint: '#ffffff',
  smile: '#593338',
  nose: '#b96260',
  paws: '#fff6e9',
  heart: '#b09aff',
  heartEdge: '#603f87',
} as const;

const lightBase = {
  // Light: a pale grey canvas with near-white cards and near-black ink.
  background: '#F3F4F6',
  /** Section and list cards, the tab bar. */
  surface: '#FDFDFE',
  /** Drawers, bottom sheets, modals. */
  surfaceElevated: '#FEFEFF',
  /** Inputs, the search bar, neutral chips and secondary buttons, pressed rows, empty progress cells. */
  surfaceMuted: '#EBEDF2',
  /** The bottom toast: a plain grey a step past the cards and the canvas, with no shadow. */
  toast: '#DDE1E9',
  /** Its hairline keeps the pill apart from rows scrolling under it. In dark mode the fill does that alone. */
  toastBorder: '#C3C9D5',
  /** The opaque cover in 우정잉 일기. Writing over it stays light in both modes. */
  redaction: '#090A0D',
  onRedaction: '#F2F4F8',
  /** Hairlines and dividers (decorative, exempt from 3:1). */
  border: '#E2E5EC',
  /** The no-priority checkbox outline, switches off, input outlines: 3:1 on every page tone. */
  control: '#707786',
  /** Titles, task titles. */
  text: '#181A20',
  /** Meta: time, duration, repeat, group headings; icons next to body text. */
  textMuted: '#464C5C',
  /** Counts, tags, placeholders, timestamps, completed items; icons next to meta text. */
  textFaint: '#616879',
  /** Text and icons on an `accent` fill, and the check on a filled priority checkbox. */
  onAccent: '#FEFEFF',
  /** Overdue dates and the overdue count, destructive labels. Small marks only, never a background. */
  danger: '#CB292C',
  /** Text and icons on a `danger` fill (the swipe-to-delete action, a confirm dialog's delete). */
  onDanger: '#FEFEFF',
  /** A faint red wash behind a warning row or pill (a repeated mistake); `danger` and `text` stay readable on it. */
  dangerSoft: '#FDECEC',
  overlay: 'rgba(18, 20, 26, 0.42)',
  shadow: '#181A20',

  // Priority (features/tasks/priority.ts): `priorityX` is the checkbox outline, the flag icon and a filled check (3:1
  // on every page tone), `priorityXText` the `!!!`/`!!`/`!` mark and a picker's label (4.5:1), `priorityXSoft` the
  // checkbox inside and a selected picker option or matrix quadrant behind them. No priority uses `control`/`textMuted`.
  priorityHigh: '#D62828',
  priorityHighText: '#C92424',
  priorityHighSoft: '#FDECEE',
  priorityMedium: '#C07302',
  priorityMediumText: '#9B5903',
  priorityMediumSoft: '#FEF5E4',
  priorityLow: '#3B66F0',
  priorityLowText: '#2B53D6',
  priorityLowSoft: '#EBF0FF',
  /** The Eisenhower matrix's fourth quadrant (나중에), which no priority maps to. */
  priorityQ4: '#1F8A56',
  priorityQ4Text: '#097747',
  priorityQ4Soft: '#E6F5ED',
};

export type BaseColors = typeof lightBase;

const darkBase: BaseColors = {
  // Dark: a cool charcoal canvas with lifted cards and off-white ink.
  background: '#121316',
  surface: '#1C1D22',
  surfaceElevated: '#25272E',
  surfaceMuted: '#2C2F38',
  toast: '#363A45',
  toastBorder: '#363A45',
  redaction: '#030406',
  onRedaction: '#F2F4F8',
  border: '#323540',
  control: '#858B99',
  // Off-white, not #FFFFFF: pure white on a dark page halates.
  text: '#F2F4F8',
  textMuted: '#B5BCCB',
  textFaint: '#9299A8',
  // Accent fills are light in the dark mode, so the ink on them is the canvas.
  onAccent: '#121316',
  danger: '#F67472',
  onDanger: '#121316',
  dangerSoft: '#351E22',
  overlay: 'rgba(6, 7, 10, 0.68)',
  shadow: '#000000',

  priorityHigh: '#FF5C63',
  priorityHighText: '#FF757B',
  priorityHighSoft: '#381E22',
  priorityMedium: '#FFB830',
  priorityMediumText: '#FFC554',
  priorityMediumSoft: '#362A16',
  priorityLow: '#5C85FF',
  priorityLowText: '#7DA0FF',
  priorityLowSoft: '#1D2947',
  priorityQ4: '#48C78E',
  priorityQ4Text: '#5DD39E',
  priorityQ4Soft: '#183329',
};

export interface Colors extends BaseColors, AccentColors {
  redactionHint: string;
  /**
   * One sequential ramp for progress data (habit cells, the year view): light, medium and full accent over the
   * surface. "Nothing" is `surfaceMuted`. Opaque, so cells keep their order in a greyscale screenshot.
   */
  accentRamp: readonly [string, string, string];
}

export function buildColors(isDark: boolean, accent: AccentColors): Colors {
  const base = isDark ? darkBase : lightBase;
  return {
    ...base,
    ...accent,
    redactionHint: mixHex(base.redaction, base.onRedaction, 0.65),
    accentRamp: [mixHex(base.surface, accent.accent, 0.22), mixHex(base.surface, accent.accent, 0.5), accent.accent],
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

/** 1 높음, 2 중간, 3 낮음, 4 없음 (the task's own `priority`). */
export type PriorityLevel = 1 | 2 | 3 | 4;

export interface PriorityTone {
  /** Checkbox outline, flag icon, a timeline block's edge. */
  mark: string;
  /** The `!!!` mark and a picker's label. */
  text: string;
  /** Inside an unchecked checkbox, behind a selected picker option; `transparent` for 없음. */
  soft: string;
  /** The fill at the moment a task is checked (없음 fills with the accent). */
  fill: string;
}

/** The four priority colours, the same everywhere: checkbox, mark, pickers, matrix, timeline. */
export function priorityTone(colors: Colors, priority: PriorityLevel): PriorityTone {
  switch (priority) {
    case 1: return { mark: colors.priorityHigh, text: colors.priorityHighText, soft: colors.priorityHighSoft, fill: colors.priorityHigh };
    case 2: return { mark: colors.priorityMedium, text: colors.priorityMediumText, soft: colors.priorityMediumSoft, fill: colors.priorityMedium };
    case 3: return { mark: colors.priorityLow, text: colors.priorityLowText, soft: colors.priorityLowSoft, fill: colors.priorityLow };
    default: return { mark: colors.control, text: colors.textMuted, soft: 'transparent', fill: colors.accent };
  }
}

/** The Eisenhower quadrants wear the priority colours: q1 high, q2 medium, q3 low, q4 its own green. */
export function quadrantTone(colors: Colors, quadrant: 'q1' | 'q2' | 'q3' | 'q4'): Omit<PriorityTone, 'fill'> {
  if (quadrant === 'q4') return { mark: colors.priorityQ4, text: colors.priorityQ4Text, soft: colors.priorityQ4Soft };
  return priorityTone(colors, quadrant === 'q1' ? 1 : quadrant === 'q2' ? 2 : 3);
}
