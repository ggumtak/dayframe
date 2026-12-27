import AsyncStorage from '@react-native-async-storage/async-storage';
import { recordStorage } from '@/features/sync/storage';
import { onlineManager } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { clearTabBarHeight, setTabBarHeight, TAB_BAR_HEIGHT } from '@/components/tabBarHeight';
import { Icon, Row, Sheet, Txt } from '@/components/ui';
import { usePendingWriteCount, useWritesStalled } from '@/data/client';
import { useProfile } from '@/data/session';
import { useTasks } from '@/data/tasks';
import { useFocusStatus } from '@/features/focus/runtime';
import { getPreference } from '@/features/settings/accountPreferences';
import { parsePersonalPrefs } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { fitTabs, isTabName, parseTabBar, resumeTab, TAB_ICONS, TAB_LABELS, type TabName, visibleTabs } from '@/features/settings/tabBar';
import { useTabBarConfig } from '@/features/settings/tabBarStore';
import { todayBadgeVisible } from '@/features/settings/todayBadge';
import { RunningDot } from '@/features/workout/RunningDot';
import { useLogicalTodayKey } from '@/lib/clock';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { rememberTab } from '@/lib/tabBeforeWorkout';
import { emitTabReselect } from '@/lib/tabScroll';
import { useMotion, useTheme } from '@/theme';

const PERSONAL_PREFS_KEY = 'dayframe-personal-prefs-v1';
const LAST_TAB_KEY = 'dayframe-last-tab-v1';
const TAB_BAR_KEY = 'dayframe-tab-bar-v1';

const subscribeOnline = (notify: () => void) => onlineManager.subscribe(notify);
const getOnlineSnapshot = () => onlineManager.isOnline();
const getOnlineServerSnapshot = () => true;

const TABS_SCREEN_OPTIONS = { headerShown: false, freezeOnBlur: true } as const;

/**
 * A small red dot on the 할 일 icon while anything is overdue (DESIGN.md rule 21: a dot, never a number). Hidden when
 * 설정 → 할 일 · 시간 기준 → 할 일 탭 빨간 점 is 꺼짐 (`todayBadgeVisible`). Alone follows the task list and the logical
 * day so the bar around it does not re-render every minute.
 */
const TodayBadge = memo(function TodayBadge() {
  const { colors } = useTheme();
  const { data: tasks } = useTasks();
  const { todayBadgeMode, dayStartHour } = usePersonalPrefs();
  const todayKey = useLogicalTodayKey(dayStartHour);
  const overdue = useMemo(
    () => todayKey.length > 0 && todayBadgeVisible(todayBadgeMode, tasks ?? [], dayStartHour, Temporal.Now.instant()),
    [tasks, todayBadgeMode, dayStartHour, todayKey],
  );
  if (!overdue) return null;
  return <View pointerEvents="none" style={[styles.overdueDot, { backgroundColor: colors.danger }]} />;
});

/** Subtle pulsing/solid accent dot on the 집중 tab icon whenever a focus timer or rest break is active. */
const FocusRunningDot = memo(function FocusRunningDot() {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const { running, isPaused, onBreak } = useFocusStatus();
  const active = !!running || onBreak;
  const shouldPulse = !!running && !isPaused && !reduced;
  const opacity = useSharedValue(1);

  useEffect(() => {
    if (!shouldPulse) {
      cancelAnimation(opacity);
      opacity.set(1);
      return;
    }
    opacity.set(
      withRepeat(
        withSequence(withTiming(0.35, { duration: 700 }), withTiming(1, { duration: 700 })),
        -1,
        false,
      ),
    );
    return () => {
      cancelAnimation(opacity);
    };
  }, [shouldPulse, opacity]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!active) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.focusDot,
        { backgroundColor: isPaused ? colors.accentRamp[1] : colors.accent, borderColor: colors.surface },
        pulseStyle,
      ]}
    />
  );
});

function TabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const online = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, getOnlineServerSnapshot);
  const pendingWrites = usePendingWriteCount();
  const stalled = useWritesStalled();
  const config = useTabBarConfig();
  const visibleNames = useMemo(() => visibleTabs(config), [config]);
  const { width, fontScale } = useWindowDimensions();
  const [moreOpen, setMoreOpen] = useState(false);
  const [labelSize, setLabelSize] = useState({ width: 0, height: 0 });
  const { bar, more } = useMemo(() => fitTabs(visibleNames, width - insets.left - insets.right, fontScale, labelSize.width),
    [visibleNames, width, fontScale, insets.left, insets.right, labelSize.width]);
  const barHeight = Math.max(TAB_BAR_HEIGHT, labelSize.height + 39);
  // The bar follows the order and visibility chosen in 설정 → 탭 바; hidden tabs stay registered as screens.
  const routes = useMemo(() => {
    const byName = new Map(state.routes.map((route) => [route.name, route]));
    return bar.flatMap((name) => byName.get(name) ?? []);
  }, [bar, state.routes]);

  const focusedRoute = state.routes[state.index];
  const focusedKey = focusedRoute?.key;
  const focusedName = focusedRoute?.name;

  const initialHasParams = Boolean(focusedRoute?.params && Object.keys(focusedRoute.params as Record<string, unknown>).length > 0);
  const startupSettledRef = useRef(focusedName !== 'index' || initialHasParams);
  const userNavigatedRef = useRef(false);
  const lastPersistedTabRef = useRef<string | null>(null);
  const stateRef = useRef(state);
  const navigateRef = useRef(navigateToTab);
  const visibleNamesRef = useRef(visibleNames);
  useEffect(() => {
    stateRef.current = state;
    navigateRef.current = navigateToTab;
    visibleNamesRef.current = visibleNames;
  });

  // Apply configured startupTab once on initial mount when landing cleanly on the default `/` route.
  useEffect(() => {
    if (startupSettledRef.current) return;
    let active = true;
    Promise.all([
      AsyncStorage.multiGet([PERSONAL_PREFS_KEY, TAB_BAR_KEY]),
      recordStorage.getItem(LAST_TAB_KEY),
    ])
      .then(([entries, storedLastTab]) => {
        if (!active || userNavigatedRef.current || startupSettledRef.current) return;
        startupSettledRef.current = true;
        const currentRoute = stateRef.current.routes[stateRef.current.index];
        if (!currentRoute || currentRoute.name !== 'index') return;
        const stored = Object.fromEntries(entries);
        const rawPrefs = getPreference(PERSONAL_PREFS_KEY) ?? stored[PERSONAL_PREFS_KEY];
        const startupTab = parsePersonalPrefs(rawPrefs).startupTab;
        const rawTabBar = getPreference(TAB_BAR_KEY) ?? stored[TAB_BAR_KEY];
        const allowedTabs = rawTabBar !== null && rawTabBar !== undefined
          ? visibleTabs(parseTabBar(rawTabBar))
          : visibleNamesRef.current;
        const fallbackTab: TabName = allowedTabs[0] ?? 'index';
        const candidate: TabName = startupTab === 'last'
          ? (resumeTab(storedLastTab) ?? fallbackTab)
          : startupTab;
        const targetTab: TabName = allowedTabs.includes(candidate) ? candidate : fallbackTab;
        if (targetTab === currentRoute.name) return;
        const targetRoute = stateRef.current.routes.find((route) => route.name === targetTab);
        if (targetRoute) navigateRef.current(targetRoute.key);
      })
      .catch(() => {
        startupSettledRef.current = true;
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => { rememberTab(focusedName); }, [focusedName]);

  // Persist the last visited visible tab once per tab switch so `startupTab: 'last'` resumes on an active bar tab.
  useEffect(() => {
    if (!startupSettledRef.current) return;
    if (isTabName(focusedName) && visibleNames.includes(focusedName) && lastPersistedTabRef.current !== focusedName) {
      lastPersistedTabRef.current = focusedName;
      recordStorage.setItem(LAST_TAB_KEY, focusedName).catch(() => {});
    }
  }, [focusedName, visibleNames]);

  function openTab(key: string, name: string) {
    userNavigatedRef.current = true;
    startupSettledRef.current = true;
    const event = emitter.emit({ type: 'tabPress', target: key, canPreventDefault: true });
    if (event.defaultPrevented) return;
    haptic.tap();
    if (key === focusedKey) emitTabReselect(name);
    else navigateToTab(key);
  }
  const moreFocused = more.some(n => n === focusedName);
  // `stalled`: a queued write the server keeps failing (details in 설정's error log); it keeps retrying.
  const syncNote = !online ? '오프라인' + (pendingWrites > 0 ? ` · 대기 ${pendingWrites}개` : '') : stalled ? '동기화 지연' : '';
  // A running workout asks for the whole screen (app/(tabs)/workout.tsx). The effects above keep following the tabs.
  const hidden = StyleSheet.flatten(focusedKey ? descriptors[focusedKey]?.options.tabBarStyle : undefined)?.display === 'none';
  useEffect(() => { if (hidden) clearTabBarHeight(); }, [hidden]);
  if (hidden) return null;
  return (
    <View>
      <View onLayout={({ nativeEvent }) => setTabBarHeight(Math.round(nativeEvent.layout.height - insets.bottom))}
        style={{ backgroundColor: colors.surface, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }}>
        {syncNote ? (
          // Opens 계정, where how sync stands and 지금 동기화 are.
          <Pressable accessibilityRole="button" accessibilityLabel={`${syncNote}, 계정 열기`} accessibilityLiveRegion="polite"
            onPress={() => router.push('/settings/account')}
            style={({ pressed }) => [styles.offline, pressed && { opacity: 0.6 }]}>
            <Icon name={online ? 'cloud-off' : 'wifi-off'} size={12} color={colors.textFaint} />
            <Txt variant="caption" tone="muted" tabular>{syncNote}</Txt>
            <Icon name="chevron-right" size={12} color={colors.textFaint} />
          </Pressable>
        ) : null}
        <Txt accessible={false} aria-hidden style={[styles.tabLabel, styles.tabLabelFocused, styles.measure]}
          maxFontSizeMultiplier={2} onLayout={({ nativeEvent: { layout } }) => {
            if (layout.width !== labelSize.width || layout.height !== labelSize.height) {
              setLabelSize({ width: layout.width, height: layout.height });
            }
          }}>{TAB_LABELS.index}</Txt>
        <View style={[styles.bar, { height: barHeight + insets.bottom, paddingBottom: insets.bottom,
          paddingLeft: insets.left, paddingRight: insets.right }]} accessibilityRole="tablist">
          {routes.map((route) => {
            const focused = route.key === focusedKey;
            const label = descriptors[route.key]?.options.title ?? route.name;
            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityLabel={label}
                aria-selected={focused}
                style={({ pressed }) => [
                  styles.tab,
                  pressed && !reduced && styles.tabPressed,
                ]}
                onPress={() => openTab(route.key, route.name)}>
                <View style={styles.tabInner}>
                  <View style={[styles.tabMark, focused && { backgroundColor: colors.accentSoft }]}>
                    <View>
                      <Icon name={TAB_ICONS[route.name as TabName] ?? 'circle'} size={21} color={focused ? colors.accentText : colors.textMuted} />
                      {route.name === 'index' ? <TodayBadge /> : null}
                      {route.name === 'focus' ? <FocusRunningDot /> : null}
                      {route.name === 'workout' ? <RunningDot /> : null}
                    </View>
                  </View>
                  <Txt
                    variant="caption"
                    tone={focused ? 'accent' : 'muted'}
                    maxFontSizeMultiplier={2}
                    numberOfLines={1}
                    style={[styles.tabLabel, focused && styles.tabLabelFocused]}>
                    {label}
                  </Txt>
                </View>
              </Pressable>
            );
          })}
          {more.length ? (
            <Pressable style={styles.tab} accessibilityRole="tab" accessibilityLabel="아래 탭 더 보기" aria-selected={moreFocused}
              onPress={() => setMoreOpen(true)}>
              <View style={styles.tabInner}>
                <View style={[styles.tabMark, moreFocused && { backgroundColor: colors.accentSoft }]}>
                  <View>
                    <Icon name="more-horizontal" size={21} color={moreFocused ? colors.accentText : colors.textMuted} />
                    {more.includes('workout') ? <RunningDot /> : null}
                  </View>
                </View>
                <Txt variant="caption" tone={moreFocused ? 'accent' : 'muted'} maxFontSizeMultiplier={2}
                  style={[styles.tabLabel, moreFocused && styles.tabLabelFocused]}>더</Txt>
              </View>
            </Pressable>
          ) : null}
        </View>
      </View>
      <Sheet visible={moreOpen && more.length > 0} onClose={() => setMoreOpen(false)} title="더 보기">
        <ScrollView style={{ flexShrink: 1 }}>
          {more.map(name => (
            <Row key={name} label={TAB_LABELS[name]} icon={TAB_ICONS[name]} onPress={() => {
              setMoreOpen(false);
              const route = state.routes.find(r => r.name === name);
              if (route) openTab(route.key, name);
            }} />
          ))}
        </ScrollView>
      </Sheet>
    </View>
  );
}

const renderTabBar = (props: BottomTabBarProps) => <TabBar {...props} />;

export default function TabsLayout() {
  // Loads the profile once per session, which also sets a new account's time zone.
  useProfile();
  return (
    // Back never walks through visited tabs: with nothing open it asks before closing the app (lib/backExit.ts).
    <Tabs backBehavior="none" screenOptions={TABS_SCREEN_OPTIONS} tabBar={renderTabBar}>
      <Tabs.Screen name="index" options={{ title: TAB_LABELS.index }} />
      <Tabs.Screen name="inbox" options={{ title: TAB_LABELS.inbox }} />
      <Tabs.Screen name="upcoming" options={{ title: TAB_LABELS.upcoming }} />
      <Tabs.Screen name="habits" options={{ title: TAB_LABELS.habits }} />
      <Tabs.Screen name="focus" options={{ title: TAB_LABELS.focus }} />
      <Tabs.Screen name="growth" options={{ title: TAB_LABELS.growth }} />
      <Tabs.Screen name="workout" options={{ title: TAB_LABELS.workout }} />
      <Tabs.Screen name="diary" options={{ title: TAB_LABELS.diary }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  // With fewer tabs each one stops growing at a comfortable width and the row stays centred.
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  tab: { flex: 1, maxWidth: 112, alignItems: 'center', justifyContent: 'center', height: '100%' },
  measure: { position: 'absolute', opacity: 0, alignSelf: 'flex-start' },
  tabInner: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  tabMark: { minWidth: 40, height: 29, alignItems: 'center', justifyContent: 'center', borderRadius: 15 },
  tabLabel: { fontSize: 11.5, lineHeight: 15 },
  tabLabelFocused: { fontWeight: '700' },
  tabPressed: { transform: [{ scale: 0.92 }] },
  overdueDot: { position: 'absolute', top: -1, right: -5, width: 6, height: 6, borderRadius: 3 },
  focusDot: {
    position: 'absolute', top: -2, right: -4, width: 8, height: 8, borderRadius: 4, borderWidth: 1.5,
  },
  offline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40 },
});
