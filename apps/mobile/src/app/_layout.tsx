// Importing the data modules registers every write's defaults before the saved cache is restored,
// so writes queued while offline in a previous run know how to resume.
import '@/data/focus';
import '@/data/habits';
import '@/data/tasks';

import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ToastHost } from '@/components/ToastHost';
import { EmptyState } from '@/components/ui';
import { persistOptions, queryClient, resumeWrites } from '@/data/client';
import { SessionProvider, useSession } from '@/data/session';
import { CrashScreen } from '@/features/diagnostics/CrashScreen';
import { installGlobalErrorHandlers } from '@/features/diagnostics/errorLog';
import { preloadDiaryStores } from '@/features/diary/store';
import { FocusLiveNotificationBridge, FocusLiveTopBar, useFocusTopBarVisible } from '@/features/focus/FocusLiveTopBar';
import { useRoutineReconcile } from '@/features/routineRun/useRoutineReconcile';
import { FocusRuntimeProvider } from '@/features/focus/runtime';
import { CommandPalette, GlobalShortcuts, KeyboardProvider, ShortcutHelpSheet } from '@/features/keyboard';
import { QuickAddProvider, TAB_BAR_HEIGHT, useQuickAdd } from '@/features/quick-add/QuickAdd';
import { BackgroundSync } from '@/features/reminders/BackgroundSync';
import { RewardBurstOverlay } from '@/features/rpg/RewardBurstOverlay';
import { RpgDailySync } from '@/features/rpg/RpgDailySync';
import { preloadRpgStore } from '@/features/rpg/store';
import { UpdateProvider } from '@/features/update/useUpdate';
import { isConfigured } from '@/lib/env';
import { LayoutProvider, TopChromeInsetContext, useLayout } from '@/lib/layoutContext';
import { keepPhonesPortrait } from '@/lib/orientation';
import { runSelfCheck } from '@/lib/selfCheck';
import { fontExtraLight, ThemeProvider, useTheme } from '@/theme';

installGlobalErrorHandlers();
preloadDiaryStores();
preloadRpgStore();
void SplashScreen.preventAutoHideAsync();
keepPhonesPortrait();
if (process.env.EXPO_PUBLIC_SELF_CHECK === '1') runSelfCheck();

function Routes({ signedIn }: { signedIn: boolean }) {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="task/[id]" />
        <Stack.Screen name="habit/[id]" />
        <Stack.Screen name="habit/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="habit/overview" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="app-update" />
        <Stack.Screen name="focus-block" />
        <Stack.Screen name="appearance" />
        <Stack.Screen name="personalization" options={{ title: '맞춤 설정' }} />
        <Stack.Screen name="tab-bar" />
        <Stack.Screen name="ai" />
        <Stack.Screen name="ai-key" />
        <Stack.Screen name="assistant/index" />
        <Stack.Screen name="assistant/ask" />
        <Stack.Screen name="assistant/organize" />
        <Stack.Screen name="assistant/plan" />
        <Stack.Screen name="assistant/breakdown" />
        <Stack.Screen name="assistant/review" />
        <Stack.Screen name="add" options={{ animation: 'none' }} />
        <Stack.Screen name="search" options={{ animation: 'fade' }} />
        <Stack.Screen name="completed" />
        <Stack.Screen name="routines" />
        <Stack.Screen name="habit-order" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
    </Stack>
  );
}

/** Records the routines a run finished while the app slept (features/routineRun). */
function RoutineReconcile() {
  useRoutineReconcile();
  return null;
}

function SignedInShell() {
  const topBarVisible = useFocusTopBarVisible();
  return (
    <TopChromeInsetContext.Provider value={topBarVisible}>
      <FocusLiveNotificationBridge />
      <RoutineReconcile />
      <FocusLiveTopBar />
      <View style={{ flex: 1 }}>
        <Routes signedIn />
      </View>
      <BackgroundSync />
      <RpgDailySync />
      <SignedInToast />
      <RewardBurstOverlay />
      <GlobalShortcuts />
      <CommandPalette />
      <ShortcutHelpSheet />
    </TopChromeInsetContext.Provider>
  );
}

function SignedInToast() {
  const { fabHidden } = useQuickAdd();
  const segments = useSegments() as readonly string[];
  const { column } = useLayout();
  const inTabs = segments[0] === '(tabs)';
  const noFabTab = inTabs && (segments[1] === 'diary' || segments[1] === 'rpg');
  // Lifts above BatchBar when multi-select hides the FAB, and leaves room for the FAB otherwise;
  // on a tablet it stays inside the centred column.
  return (
    <ToastHost
      bottomOffset={fabHidden ? TAB_BAR_HEIGHT + 92 : TAB_BAR_HEIGHT}
      rightInset={column.inset + (fabHidden || noFabTab ? 0 : 70)}
      leftInset={column.inset}
    />
  );
}

/** How long the splash waits for the ExtraLight task-title face before the app shows with the fallback face. */
const FONT_WAIT_MS = 1500;

/**
 * Loads the bundled Pretendard ExtraLight face (theme `fontExtraLight`, task titles) at runtime. Ready once the files load, fail to load
 * (text then falls back to the system face) or `FONT_WAIT_MS` passes, so a slow or broken font never holds the app.
 */
function useTitleFont(): boolean {
  const [loaded, error] = useFonts({
    [fontExtraLight]: require('../../assets/fonts/Pretendard-ExtraLight.otf'),
  });
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), FONT_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return loaded || !!error || timedOut;
}

function App({ fontsReady }: { fontsReady: boolean }) {
  const { colors, isDark } = useTheme();
  const { account, isLoading } = useSession();

  useEffect(() => {
    if (!isLoading && fontsReady) void SplashScreen.hideAsync();
  }, [isLoading, fontsReady]);

  if (!isConfigured) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <EmptyState
          icon="cloud-off" title="서버 연결 설정이 필요합니다"
          message="현재 빌드에 Supabase 연결 정보가 포함되어 있지 않습니다. EXPO_PUBLIC_SUPABASE_URL과 EXPO_PUBLIC_SUPABASE_KEY를 설정한 뒤 다시 빌드해 주세요." />
      </View>
    );
  }
  if (isLoading || !fontsReady) return <View style={{ flex: 1, backgroundColor: colors.background }} />;

  const signedIn = !!account;
  const base = isDark ? DarkTheme : DefaultTheme;
  return (
    <NavigationTheme
      value={{ ...base, colors: { ...base.colors, background: colors.background, card: colors.surface, text: colors.text, border: colors.border, primary: colors.accent } }}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <UpdateProvider>
        {signedIn ? (
          <KeyboardProvider>
            <FocusRuntimeProvider>
              <QuickAddProvider>
                <SignedInShell />
              </QuickAddProvider>
            </FocusRuntimeProvider>
          </KeyboardProvider>
        ) : (
          <>
            <Routes signedIn={false} />
            <ToastHost bottomOffset={0} rightInset={0} />
          </>
        )}
      </UpdateProvider>
    </NavigationTheme>
  );
}

/** Shown instead of the app when rendering throws (expo-router's convention for a route's error boundary). */
export const ErrorBoundary = CrashScreen;

export default function RootLayout() {
  const fontsReady = useTitleFont();
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <LayoutProvider>
          <ThemeProvider>
            <PersistQueryClientProvider
              client={queryClient} persistOptions={persistOptions}
              onSuccess={() => void resumeWrites()}>
              <SessionProvider>
                <App fontsReady={fontsReady} />
              </SessionProvider>
            </PersistQueryClientProvider>
          </ThemeProvider>
        </LayoutProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
