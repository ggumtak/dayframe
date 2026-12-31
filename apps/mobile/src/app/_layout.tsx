import { MeditationBridge } from '@/features/meditation/MeditationBridge';
// Importing the data modules registers every write's defaults before the saved cache is restored,
// so writes queued while offline in a previous run know how to resume.
import '@/data/focus';
import '@/data/habits';
import '@/data/tasks';

import { useAssistantRoute } from '@/features/ai/assistantSource';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { Dimensions, type GestureResponderEvent, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppDrawer } from '@/components/AppDrawer';
import { Later } from '@/components/Later';
import { useTabBarHeight } from '@/components/tabBarHeight';
import { ToastHost } from '@/components/ToastHost';
import { EmptyState } from '@/components/ui';
import { persistOptions, queryClient, resumeWrites } from '@/data/client';
import { SessionProvider, useSession } from '@/data/session';
import { CrashScreen } from '@/features/diagnostics/CrashScreen';
import { installGlobalErrorHandlers } from '@/features/diagnostics/errorLog';
import { useDrawerOpen } from '@/features/drawer';
import { FocusLiveNotificationBridge, MeditationTopBar, useMeditationBarVisible } from '@/features/focus/FocusLiveTopBar';
import { PomodoroBreakPopup } from '@/features/focus/PomodoroBreakPopup';
import { useRoutineReconcile } from '@/features/routineRun/useRoutineReconcile';
import { FocusRuntimeProvider } from '@/features/focus/runtime';
import { GrowthBridge } from '@/features/growth/GrowthBridge';
import { CommandPalette, GlobalShortcuts, KeyboardProvider, ShortcutHelpSheet } from '@/features/keyboard';
import { PlanningActiveBanner, usePlanningBannerShown } from '@/features/planning/PlanningActiveBanner';
import { PlanningBridge } from '@/features/planning/PlanningBridge';
import { FAB_SIZE, hasQuickAddFab, QuickAddProvider, useQuickAdd } from '@/features/quick-add/QuickAdd';
import { BackgroundSync } from '@/features/reminders/BackgroundSync';
import { noteTextFocus } from '@/features/voice/useVoice';
import { DiaryBridge } from '@/features/widget/DiaryBridge';
import { ResolutionBridge } from '@/features/widget/ResolutionBridge';
import { purgeRetiredRecords } from '@/features/sync/purgeRetired';
import { AutoUpdate } from '@/features/update/AutoUpdate';
import { UpdateProvider } from '@/features/update/useUpdate';
import { cancelBackExit, cancelBackExitOnTouch } from '@/lib/backExit';
import { isConfigured } from '@/lib/env';
import { noteTyped, noteUse } from '@/lib/inUse';
import { LayoutProvider, TopChromeInsetContext, useLayout } from '@/lib/layoutContext';
import { keepPhonesPortrait } from '@/lib/orientation';
import { runSelfCheck } from '@/lib/selfCheck';
import { reopenSingular } from '@/lib/singularRoute';
import { space, ThemeProvider, useTheme } from '@/theme';

import { HardwareKeyScope } from '../../modules/hardware-keys';

const TASK_TOOLBAR_HEIGHT = 52;
const BATCH_BAR_CLEARANCE = 116;

// Also after a failed restore: writes queued since then must still be sent.
const handlePersistSuccess = () => {
  void resumeWrites();
};

installGlobalErrorHandlers();
purgeRetiredRecords();
void SplashScreen.preventAutoHideAsync();
keepPhonesPortrait();
if (process.env.EXPO_PUBLIC_SELF_CHECK === '1') runSelfCheck();

function Routes({ signedIn }: { signedIn: boolean }) {
  const { colors } = useTheme();
  const screenOptions = useMemo(
    () => ({ headerShown: false, contentStyle: { backgroundColor: colors.background } }),
    [colors.background],
  );
  return (
    <Stack screenOptions={screenOptions} UNSTABLE_router={reopenSingular}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="morning-plan" />
        <Stack.Screen name="settings/planning" />
        <Stack.Screen name="bucket-list" />
        <Stack.Screen name="resolution/evening" dangerouslySingular />
        <Stack.Screen name="resolution/sunday" />
        {/* One at a time: two would keep the same draft. */}
        <Stack.Screen name="resolution/capture" dangerouslySingular />
        <Stack.Screen name="reading" />
        <Stack.Screen name="note" />
        <Stack.Screen name="deleted-notes" />
        <Stack.Screen name="skin" />
        <Stack.Screen name="task/[id]" />
        <Stack.Screen name="habit/[id]" />
        <Stack.Screen name="habit/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="habit/overview" />
        {/* 설정 and the screens it opens (features/settings/settingsIndex.ts lists them for search). */}
        <Stack.Screen name="settings/index" options={{ title: '설정' }} />
        <Stack.Screen name="settings/account" options={{ title: '계정' }} />
        <Stack.Screen name="appearance" options={{ title: '화면 테마 · 표시' }} />
        <Stack.Screen name="tab-bar" options={{ title: '아래 탭 · 시작 화면' }} />
        <Stack.Screen name="resolution/lock-screen" options={{ title: '잠금화면 다짐' }} />
        <Stack.Screen name="settings/today" options={{ title: '할 일 · 시간 기준' }} />
        <Stack.Screen name="settings/gestures" options={{ title: '빠른 추가 · 밀기 동작' }} />
        <Stack.Screen name="settings/focus" options={{ title: '집중 타이머 · 소리 · 알림' }} />
        <Stack.Screen name="focus-records" />
        <Stack.Screen name="focus-block" options={{ title: '앱 차단 · 루틴 허용 앱' }} />
        <Stack.Screen name="settings/reminders" options={{ title: '할 일 · 습관 알림' }} />
        <Stack.Screen name="ai-key" options={{ title: '에일리 설정' }} />
        <Stack.Screen name="ai" options={{ title: '외부 AI 연결' }} />
        <Stack.Screen name="settings/data" options={{ title: '데이터 · 백업 · 동기화' }} />
        <Stack.Screen name="settings/keyboard" options={{ title: '키보드 단축키' }} />
        <Stack.Screen name="app-update" options={{ title: '앱 업데이트 · 정보' }} />
        <Stack.Screen name="assistant/index" />
        <Stack.Screen name="assistant/ask" />
        <Stack.Screen name="assistant/organize" />
        <Stack.Screen name="assistant/plan" />
        <Stack.Screen name="assistant/breakdown" />
        <Stack.Screen name="assistant/review" />
        <Stack.Screen name="add" options={{ animation: 'none' }} />
        <Stack.Screen name="search" options={{ animation: 'fade' }} />
        <Stack.Screen name="records-search" />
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
  const topBarVisible = useMeditationBarVisible();
  const planningBanner = usePlanningBannerShown();
  return (
    <TopChromeInsetContext.Provider value={topBarVisible || planningBanner}>
      <MeditationBridge />
      <FocusLiveNotificationBridge />
      <RoutineReconcile />
      <PlanningBridge />
      <ResolutionBridge />
      <DiaryBridge />
      <MeditationTopBar />
      <PlanningActiveBanner belowTopBar={topBarVisible} />
      <View style={{ flex: 1 }}>
        <Routes signedIn />
      </View>
      <PomodoroBreakPopup />
      <AppDrawer />
      <Later><BackgroundSync /></Later>
      <SignedInToast />
      <GlobalShortcuts />
      <CommandPalette />
      <ShortcutHelpSheet />
      {/* Last: just before a restart it covers everything above. */}
      <AutoUpdate />
    </TopChromeInsetContext.Provider>
  );
}

function SignedInToast() {
  const { fabHidden, batchBarVisible } = useQuickAdd();
  const drawerOpen = useDrawerOpen();
  const segments = useSegments() as readonly string[];
  useAssistantRoute(segments);
  const { column, twoPane } = useLayout();
  const tabBarHeight = useTabBarHeight();
  const route = segments.join('/');
  useEffect(() => cancelBackExit(), [route]);
  const inTabs = segments[0] === '(tabs)';
  const onTodayTab = inTabs && (segments[1] === undefined || segments[1] === 'index');
  const taskChecks = onTodayTab || (inTabs && (segments[1] === 'inbox' || segments[1] === 'upcoming'));
  const habitChecks = inTabs && segments[1] === 'habits';
  const onTaskDetail = segments[0] === 'task';
  const bottomOffset = inTabs
    ? tabBarHeight
    : onTaskDetail
      ? TASK_TOOLBAR_HEIGHT
      : 0;
  const bottomInset = batchBarVisible ? BATCH_BAR_CLEARANCE : 0;
  // In two-pane Today layout the FAB lives inside the left list pane, so align the toast to the same pane.
  const paneFrame = twoPane && onTodayTab ? twoPane : null;
  const fabVisible = hasQuickAddFab(segments) && !fabHidden && !drawerOpen;
  const leftInset = paneFrame ? paneFrame.inset : column.inset;
  const rightInset = (paneFrame ? paneFrame.inset + paneFrame.sideWidth : column.inset)
    + (fabVisible ? FAB_SIZE + space.md : 0);
  return (
    <ToastHost
      clearChecks={taskChecks ? 'left' : habitChecks ? 'right' : undefined}
      bottomOffset={bottomOffset}
      bottomInset={bottomInset}
      rightInset={rightInset}
      leftInset={leftInset}
    />
  );
}

function App() {
  const { colors, isDark } = useTheme();
  const { account, isLoading } = useSession();

  useEffect(() => {
    if (!isLoading) void SplashScreen.hideAsync();
  }, [isLoading]);

  const navTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: colors.background,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
        primary: colors.accent,
      },
    };
  }, [isDark, colors.background, colors.surface, colors.text, colors.border, colors.accent]);

  if (!isConfigured) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <EmptyState
          icon="cloud-off" title="서버 연결 설정이 필요해요."
          message="현재 빌드에 Supabase 연결 정보가 들어 있지 않아요. EXPO_PUBLIC_SUPABASE_URL과 EXPO_PUBLIC_SUPABASE_KEY를 설정한 뒤 다시 빌드해 주세요." />
      </View>
    );
  }
  if (isLoading) return <View style={{ flex: 1, backgroundColor: colors.background }} />;

  const signedIn = !!account;
  return (
    <NavigationTheme value={navTheme}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <UpdateProvider>
        {signedIn ? (
          <KeyboardProvider>
            <FocusRuntimeProvider>
              <GrowthBridge key={account.id} owner={account.id} />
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

const handleTouchStart = ({ nativeEvent }: GestureResponderEvent) => {
  noteUse();
  cancelBackExitOnTouch(nativeEvent.pageX, Dimensions.get('window').width);
};

// The events of a text box bubble up to here, though the types know them only on the box itself.
const typing = { onChange: noteTyped, onFocus: noteTextFocus } as object;

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }} onTouchStart={handleTouchStart} onTouchEnd={cancelBackExit} {...typing}>
      {/* Ctrl+Backspace / Ctrl+Delete delete a word in every field (modules/hardware-keys). */}
      <HardwareKeyScope style={{ flex: 1 }}>
        <SafeAreaProvider>
          <LayoutProvider>
            <ThemeProvider>
              <PersistQueryClientProvider
                client={queryClient} persistOptions={persistOptions}
                onSuccess={handlePersistSuccess} onError={handlePersistSuccess}>
                <SessionProvider>
                  <App />
                </SessionProvider>
              </PersistQueryClientProvider>
            </ThemeProvider>
          </LayoutProvider>
        </SafeAreaProvider>
      </HardwareKeyScope>
    </GestureHandlerRootView>
  );
}
