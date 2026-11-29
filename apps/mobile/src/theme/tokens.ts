// The colour tokens: every colour the app draws comes from here (see DESIGN.md at the repository root).
// Free of React Native so node:test can check every pair for contrast.
//
// Look: 타임페이지 — a deep green page with ivory ink and one thin gold accent (dark, 밤, the default), or ivory paper
// with deep-green ink and a darker ochre accent (light, 종이). Budget: one accent (interactive, selected, progress,
// 지금) and one red (overdue, destructive). Every other colour is a low-chroma neutral, either a faint green
// (OKLCH hue 125–185°) or the ivory of paper and ink (hue ≈ 88°); hierarchy comes from text, textMuted and textFaint
// plus size and weight, not from hue. The two modes are tuned separately, never inverted copies of each other.

import { type AccentColors, accentPalette, type AccentId } from '../features/settings/palettes.ts';

import { mixHex } from './color.ts';

const lightBase = {
  // 종이: ivory paper and deep-green ink.
  background: '#F5F0E4',
  surface: '#FAF6EC',
  /** Elevated sheets, toasts and floating chrome. */
  surfaceElevated: '#FFFCF4',
  /** Inputs, neutral chips and secondary buttons, pressed rows, empty progress cells. */
  surfaceMuted: '#EAE3D3',
  /** Hairlines and dividers (decorative, exempt from 3:1). */
  border: '#DDD5C3',
  /** Unchecked checkbox rings, switches off, input outlines: 3:1 on every page tone. */
  control: '#7C8575',
  /** Titles, task titles, priority marks. */
  text: '#1A2D27',
  /** Meta: time, duration, repeat, group headings; icons next to body text. */
  textMuted: '#56655E',
  /** Counts, tags, placeholders, timestamps, completed items; icons next to meta text. */
  textFaint: '#7C877F',
  /** Text and icons on an `accent` fill. */
  onAccent: '#FFFCF4',
  /** Overdue dates and the overdue count, destructive labels. Small marks only, never a background. */
  danger: '#B1402E',
  /** Text and icons on a `danger` fill (the swipe-to-delete action, a confirm dialog's delete). */
  onDanger: '#FFFCF4',
  overlay: 'rgba(14, 32, 28, 0.38)',
  shadow: '#0E201C',
};

export type BaseColors = typeof lightBase;

const darkBase: BaseColors = {
  // 밤 (the default and reference look): a deep green page with ivory ink.
  background: '#0E201C',
  surface: '#132823',
  surfaceElevated: '#18302A',
  surfaceMuted: '#1D3730',
  border: '#26413A',
  control: '#6E8C83',
  // Ivory, not #FFFFFF: pure white on a dark page halates.
  text: '#F4EEDF',
  textMuted: '#A8BAB2',
  textFaint: '#7D958D',
  // Accent fills are light in the dark mode, so the ink on them is the page green.
  onAccent: '#0E201C',
  danger: '#EBA08C',
  onDanger: '#0E201C',
  overlay: 'rgba(4, 12, 10, 0.6)',
  shadow: '#000000',
};

export interface Colors extends BaseColors, AccentColors {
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
