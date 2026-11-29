import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, type TextStyle, useColorScheme } from 'react-native';

import { type AccentId, DEFAULT_ACCENT, DEFAULT_MODE, parseAccent, parseThemeMode, type ThemeMode } from '@/features/settings/palettes';

import { type Colors, colorsFor } from './tokens';

export { ACCENTS, type AccentId, type AccentPalette, DEFAULT_MODE, type ThemeMode } from '@/features/settings/palettes';
export { type MotionConfig, SPRING_GENTLE, SPRING_SNAPPY, TIMING_FAST, TIMING_SHEET, useMotion } from './motion';
export type { Colors } from './tokens';


export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 10, lg: 14, xl: 20, sheet: 24, pill: 999 } as const;
/**
 * The app's own typeface, bundled so text looks the same on every phone. Android picks the right file for
 * each fontWeight from the family registered in app.config.ts; the web build falls back to the system font.
 */
export const fontFamily = Platform.OS === 'android' ? 'Pretendard' : undefined;
/**
 * The night-mode task-title face (DESIGN.md rule 20): Pretendard ExtraLight, subset to KS X 1001 Hangul + ASCII and loaded at
 * start by src/app/_layout.tsx (expo-font `useFonts`) under this family name, on every platform. The family is one
 * weight, so its styles keep `fontWeight: 'normal'`; until the file loads (or if it fails) text falls back to the
 * system face. (The native Pretendard family registered in app.config.ts carries 400–800 only.)
 */
export const fontExtraLight = 'Pretendard-ExtraLight';
/**
 * The sans family by name, for a span inside an ExtraLight title that must not inherit it (the bold `!!!` mark):
 * Pretendard on Android, the system stack elsewhere ('System' is mapped by React Native and react-native-web).
 */
export const fontSans = fontFamily ?? 'System';
const androidFontFix = Platform.OS === 'android' ? ({ includeFontPadding: false } as const) : ({} as const);
/** Paper needs fuller strokes on small Hangul. Night uses the bundled ExtraLight face. */
const paperTitleFace = { fontFamily, fontWeight: '500' } as const;
const nightTitleFace = { fontFamily: fontExtraLight, fontWeight: 'normal' } as const;
/** The `!!!` / `!!` / `!` before an ExtraLight title: bold sans, never the title's face (DESIGN.md rule 6). */
export const priorityMarkStyle = { fontFamily: fontSans, fontWeight: '700' } as const;

export const type = {
  /** The big date at the top of 오늘 and the day views, and big numbers (timer, habit stats): Pretendard SemiBold. */
  display: { fontSize: 40, lineHeight: 46, fontFamily, fontWeight: '600', letterSpacing: -1.2, ...androidFontFix },
  /** Screen titles (<Header>): Pretendard SemiBold. */
  title: { fontSize: 28, lineHeight: 34, fontFamily, fontWeight: '600', letterSpacing: -0.8, ...androidFontFix },
  /** The 지금 task title. The theme supplies its face. */
  nowTitle: { fontSize: 20, lineHeight: 27, letterSpacing: -0.4, ...androidFontFix },
  /** Task and plan titles in rows, the timeline, search and sheets. */
  taskTitle: { fontSize: 16, lineHeight: 22, letterSpacing: -0.2, ...androidFontFix },
  /** A small spaced name for a block, said once ("지금", weekdays, section names); accent or muted ink. */
  eyebrow: { fontSize: 12, lineHeight: 16, fontFamily, fontWeight: '600', letterSpacing: 1, ...androidFontFix },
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
  taskTitleFace: nightTitleFace, colors: colorsFor(true, DEFAULT_ACCENT), isDark: true, mode: DEFAULT_MODE, setMode: () => {}, accent: DEFAULT_ACCENT, setAccent: () => {},
});
const STORAGE_KEY = 'dayframe-theme';
const ACCENT_KEY = 'dayframe-accent';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  // Mode and accent live in one state so the stored pair arrives in a single repaint at startup.
  const [prefs, setPrefs] = useState<{ mode: ThemeMode; accent: AccentId }>({ mode: DEFAULT_MODE, accent: DEFAULT_ACCENT });
  const touched = useRef(false);

  useEffect(() => {
    AsyncStorage.multiGet([STORAGE_KEY, ACCENT_KEY]).then((entries) => {
      if (touched.current) return;
      const stored = Object.fromEntries(entries);
      const mode = parseThemeMode(stored[STORAGE_KEY]);
      const accent = parseAccent(stored[ACCENT_KEY]);
      // A retired accent (파랑, 청록, 보라, 슬레이트, …) reads back as 금색; store that so it stays 금색.
      if (stored[ACCENT_KEY] && stored[ACCENT_KEY] !== accent) AsyncStorage.setItem(ACCENT_KEY, accent).catch(() => {});
      setPrefs((current) => (current.mode === mode && current.accent === accent ? current : { mode, accent }));
    }).catch(() => {});
  }, []);

  const setMode = useCallback((mode: ThemeMode) => {
    touched.current = true;
    setPrefs((current) => (current.mode === mode ? current : { ...current, mode }));
    AsyncStorage.setItem(STORAGE_KEY, mode).catch(() => {});
  }, []);

  const setAccent = useCallback((accent: AccentId) => {
    touched.current = true;
    setPrefs((current) => (current.accent === accent ? current : { ...current, accent }));
    AsyncStorage.setItem(ACCENT_KEY, accent).catch(() => {});
  }, []);

  const { mode, accent } = prefs;
  const value = useMemo<ThemeValue>(() => {
    const isDark = mode === 'system' ? system === 'dark' : mode === 'dark';
    return { colors: colorsFor(isDark, accent), taskTitleFace: isDark ? nightTitleFace : paperTitleFace, isDark, mode, setMode, accent, setAccent };
  }, [mode, accent, system, setMode, setAccent]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
