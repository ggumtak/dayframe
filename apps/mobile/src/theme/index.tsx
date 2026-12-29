import { createContext, type ReactNode, useCallback, useContext, useMemo } from 'react';
import { Platform, type TextStyle, useColorScheme } from 'react-native';

import { usePreference, writePreference } from '@/features/settings/accountPreferences';
import { type AccentId, DEFAULT_ACCENT, DEFAULT_MODE, parseAccent, parseThemeMode, type ThemeMode } from '@/features/settings/palettes';

import { type Colors, colorsFor } from './tokens';

export { ACCENTS, type AccentId, type AccentPalette, DEFAULT_MODE, type ThemeMode } from '@/features/settings/palettes';
export { type MotionConfig, SPRING_GENTLE, SPRING_SNAPPY, TIMING_FAST, TIMING_SHEET, useMotion } from './motion';
export { priorityTone, type PriorityLevel, type PriorityTone, quadrantTone } from './tokens';
export type { Colors } from './tokens';


export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** `card` is the one radius for content on the canvas: `SectionCard`, `Card`, matrix quadrants, the routine bar. */
export const radius = { sm: 8, md: 10, card: 16, lg: 14, xl: 20, sheet: 24, pill: 999 } as const;
/** The compact one-line bar at the top of every tab and pushed screen (`Header`). */
export const APP_BAR_HEIGHT = 52;
/** How far cards sit from the screen's left and right edges, and from each other. */
export const CARD_INSET = 12;
export const CARD_GAP = 10;
/**
 * The app's own typeface, bundled so text looks the same on every phone. Android picks the right file for
 * each fontWeight from the family registered in app.config.ts; the web build falls back to the system font.
 */
export const fontFamily = Platform.OS === 'android' ? 'Pretendard' : undefined;
/**
 * The sans family by name, for a span inside a title that must not inherit the title's weight (the bold `!!!` mark):
 * Pretendard on Android, the system stack elsewhere ('System' is mapped by React Native and react-native-web).
 */
export const fontSans = fontFamily ?? 'System';
/** The 다짐's own light 명조, wherever one is shown large. It has this one weight: always give it with fontWeight '400'. */
export const fontMyeongjo = Platform.OS === 'android' ? 'DayframeMyeongjo' : 'serif';
const androidFontFix = Platform.OS === 'android' ? ({ includeFontPadding: false } as const) : ({} as const);
/**
 * Task titles in both modes: Pretendard Medium, full strokes that keep small Hangul legible in the light and the dark mode alike
 * (the native family in app.config.ts carries 400–800, so nothing loads at start).
 */
const titleFace = { fontFamily, fontWeight: '500' } as const;
/** The `!!!` / `!!` / `!` before a title: bold sans, never the title's face. */
export const priorityMarkStyle = { fontFamily: fontSans, fontWeight: '700' } as const;

export const type = {
  /** The big date at the top of 오늘 and the day views, and big numbers (timer, habit stats): Pretendard SemiBold. */
  display: { fontSize: 40, lineHeight: 46, fontFamily, fontWeight: '600', letterSpacing: -1.2, ...androidFontFix },
  /** The one-line app bar's title (<Header>): 20 px Bold. */
  appBar: { fontSize: 20, lineHeight: 26, fontFamily, fontWeight: '700', letterSpacing: -0.4, ...androidFontFix },
  /** Large titles inside a screen (a routine step, a habit's count): Pretendard SemiBold. */
  title: { fontSize: 28, lineHeight: 34, fontFamily, fontWeight: '600', letterSpacing: -0.8, ...androidFontFix },
  /** The 지금 task title. The theme supplies its face. */
  nowTitle: { fontSize: 20, lineHeight: 27, letterSpacing: -0.4, ...androidFontFix },
  /** Task and plan titles in rows, the timeline, search and sheets (the theme supplies Medium). */
  taskTitle: { fontSize: 16, lineHeight: 22, letterSpacing: -0.2, ...androidFontFix },
  /** A small spaced name for a block, said once ("지금", weekdays, section names); accent or muted ink. */
  eyebrow: { fontSize: 13, lineHeight: 18, fontFamily, fontWeight: '600', letterSpacing: 0, ...androidFontFix },
  heading: { fontSize: 20, lineHeight: 26, fontFamily, fontWeight: '700', letterSpacing: -0.2, ...androidFontFix },
  section: { fontSize: 14, lineHeight: 20, fontFamily, fontWeight: '700', letterSpacing: -0.1, ...androidFontFix },
  body: { fontSize: 16, lineHeight: 22, fontFamily, fontWeight: '400', letterSpacing: -0.15, ...androidFontFix },
  bodyStrong: { fontSize: 16, lineHeight: 22, fontFamily, fontWeight: '600', letterSpacing: -0.15, ...androidFontFix },
  small: { fontSize: 13, lineHeight: 18, fontFamily, fontWeight: '400', ...androidFontFix },
  smallStrong: { fontSize: 13, lineHeight: 18, fontFamily, fontWeight: '600', ...androidFontFix },
  meta: { fontSize: 12, lineHeight: 16, fontFamily, fontWeight: '400', ...androidFontFix },
  metaStrong: { fontSize: 12, lineHeight: 16, fontFamily, fontWeight: '600', ...androidFontFix },
  caption: { fontSize: 11, lineHeight: 14, fontFamily, fontWeight: '500', ...androidFontFix },
} as const;

/** A soft lift for cards and floating controls that reads the same on both platforms. */
export function elevation(colors: Colors, level: 1 | 2 = 1) {
  return Platform.select({
    android: { elevation: level === 1 ? 2 : 8, shadowColor: colors.shadow },
    default: {
      shadowColor: colors.shadow, shadowOpacity: level === 1 ? 0.06 : 0.16,
      shadowRadius: level === 1 ? 6 : 16, shadowOffset: { width: 0, height: level === 1 ? 2 : 6 },
    },
  });
}

interface ThemeValue {
  taskTitleFace: Pick<TextStyle, 'fontFamily' | 'fontWeight'>;
  colors: Colors; isDark: boolean; mode: ThemeMode; setMode: (mode: ThemeMode) => void;
  /** The chosen accent palette (외관 → 강조색); only the interactive colour family changes with it. */
  accent: AccentId; setAccent: (accent: AccentId) => void;
}

const ThemeContext = createContext<ThemeValue>({
  taskTitleFace: titleFace, colors: colorsFor(true, DEFAULT_ACCENT), isDark: true, mode: DEFAULT_MODE, setMode: () => {}, accent: DEFAULT_ACCENT, setAccent: () => {},
});
const STORAGE_KEY = 'dayframe-theme';
const ACCENT_KEY = 'dayframe-accent';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const mode = parseThemeMode(usePreference(STORAGE_KEY));
  const accent = parseAccent(usePreference(ACCENT_KEY));
  const setMode = useCallback((value: ThemeMode) => { void writePreference(STORAGE_KEY, value).catch(() => {}); }, []);
  const setAccent = useCallback((value: AccentId) => { void writePreference(ACCENT_KEY, value).catch(() => {}); }, []);
  const value = useMemo<ThemeValue>(() => {
    const isDark = mode === 'system' ? system === 'dark' : mode === 'dark';
    return { colors: colorsFor(isDark, accent), taskTitleFace: titleFace, isDark, mode, setMode, accent, setAccent };
  }, [mode, accent, system, setMode, setAccent]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
