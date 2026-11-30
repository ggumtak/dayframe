import AsyncStorage from '@react-native-async-storage/async-storage';
import { onlineManager } from '@tanstack/react-query';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { memo, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Txt } from '@/components/ui';
import { usePendingWriteCount, useWritesStalled } from '@/data/client';
import { useProfile } from '@/data/session';
import { useTasks } from '@/data/tasks';
import { GlobalFocusMiniBar, useFocusStatus } from '@/features/focus/runtime';
import { TAB_BAR_HEIGHT } from '@/features/quick-add/QuickAdd';
import { claimableNotificationsCount } from '@/features/rpg/engine';
import { useRpgState } from '@/features/rpg/store';
import { parsePersonalPrefs } from '@/features/settings/prefs';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { TAB_ICONS, TAB_LABELS, type TabName, visibleTabs } from '@/features/settings/tabBar';
import { useTabBarConfig } from '@/features/settings/tabBarStore';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, dueDate, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { emitTabReselect } from '@/lib/tabScroll';
import { useMotion, useTheme } from '@/theme';

const PERSONAL_PREFS_KEY = 'dayframe-personal-prefs-v1';
const LAST_TAB_KEY = 'dayframe-last-tab-v1';
const VALID_TABS: readonly TabName[] = ['index', 'rpg', 'inbox', 'upcoming', 'habits', 'focus', 'diary'];

function isTabName(value: unknown): value is TabName {
  return typeof value === 'string' && (VALID_TABS as readonly string[]).includes(value);
}

/**
 * A small red dot on the 오늘 icon while anything is overdue (DESIGN.md rule 21: a dot, never a number). Hidden when
 * `todayBadgeMode` is 'off'. Respects `dayStartHour` (`logicalToday`), and alone follows the task list and the clock
 * so the bar around it does not re-render every minute.
 */
const TodayBadge = memo(function TodayBadge() {
  const { colors } = useTheme();
  const { data: tasks } = useTasks();
  const { todayBadgeMode, dayStartHour } = usePersonalPrefs();
  const minute = useMinute();
  const overdue = useMemo(() => {
    if (todayBadgeMode === 'off' || minute < 0) return false;
    const nowInstant = Temporal.Now.instant();
    return (tasks ?? []).some((task) => {
      const date = dueDate(task);
      if (!date) return false;
      return Temporal.PlainDate.compare(date, logicalToday(task.timezone, dayStartHour, nowInstant)) < 0;
    });
  }, [tasks, todayBadgeMode, dayStartHour, minute]);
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
        { backgroundColor: isPaused ? colors.accentRamp[1] : colors.accent, borderColor: colors.background },
        pulseStyle,
      ]}
    />
  );
});

/** Gold notification dot on the 퀘스트 tab whenever a login reward, chest, pet adventure, or achievement is ready. */
const RpgBadge = memo(function RpgBadge() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const { dayStartHour } = usePersonalPrefs();
  const minute = useMinute();
  const hasClaimable = useMemo(() => {
    const nowInstant = Temporal.Instant.fromEpochMilliseconds(minute * 60_000);
    const todayIso = logicalToday(deviceTimeZone(), dayStartHour, nowInstant).toString();
    return claimableNotificationsCount(rpg, todayIso, minute * 60_000) > 0;
  }, [rpg, dayStartHour, minute]);
  if (!hasClaimable) return null;
  return <View pointerEvents="none" style={[styles.overdueDot, { backgroundColor: colors.gold }]} />;
});

function TabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const online = useSyncExternalStore((notify) => onlineManager.subscribe(notify), () => onlineManager.isOnline(), () => true);
  const pendingWrites = usePendingWriteCount();
  const stalled = useWritesStalled();
  const config = useTabBarConfig();
  // The bar follows the order and visibility chosen in 설정 → 탭 바; hidden tabs stay registered as screens.
  const routes = useMemo(() => {
    const byName = new Map(state.routes.map((route) => [route.name, route]));
    return visibleTabs(config).flatMap((name) => byName.get(name) ?? []);
  }, [config, state.routes]);

  const focusedRoute = state.routes[state.index];
  const focusedKey = focusedRoute?.key;
  const focusedName = focusedRoute?.name;
  const isFocusTab = focusedName === 'focus';

  const initialHasParams = Boolean(focusedRoute?.params && Object.keys(focusedRoute.params as Record<string, unknown>).length > 0);
  const startupSettledRef = useRef(focusedName !== 'index' || initialHasParams);
  const userNavigatedRef = useRef(false);
  const stateRef = useRef(state);
  const navigateRef = useRef(navigateToTab);
  useEffect(() => {
    stateRef.current = state;
    navigateRef.current = navigateToTab;
  });

  // Apply configured startupTab once on initial mount when landing cleanly on the default `/` route.
  useEffect(() => {
    if (startupSettledRef.current) return;
    let active = true;
    AsyncStorage.multiGet([PERSONAL_PREFS_KEY, LAST_TAB_KEY])
      .then((entries) => {
        if (!active || userNavigatedRef.current || startupSettledRef.current) return;
        startupSettledRef.current = true;
        const currentRoute = stateRef.current.routes[stateRef.current.index];
        if (!currentRoute || currentRoute.name !== 'index') return;
        const stored = Object.fromEntries(entries);
        const inMemoryStartup = getPersonalPrefs().startupTab;
        const startupTab = inMemoryStartup !== 'index'
          ? inMemoryStartup
          : parsePersonalPrefs(stored[PERSONAL_PREFS_KEY]).startupTab;
        const targetTab: TabName = startupTab === 'last'
          ? (isTabName(stored[LAST_TAB_KEY]) ? stored[LAST_TAB_KEY] : 'index')
          : startupTab;
        if (targetTab === 'index') return;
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

  // Persist the last visited tab so `startupTab: 'last'` resumes where the user left off.
  useEffect(() => {
    if (!startupSettledRef.current) return;
    if (isTabName(focusedName)) {
      AsyncStorage.setItem(LAST_TAB_KEY, focusedName).catch(() => {});
    }
  }, [focusedName]);

  return (
    <View>
      <GlobalFocusMiniBar hidden={isFocusTab} />
      <View style={{ backgroundColor: colors.surface, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }}>
        {!online ? (
          <View style={styles.offline} accessibilityLiveRegion="polite">
            <Icon name="wifi-off" size={12} color={colors.textFaint} />
            <Txt variant="caption" tone="muted" tabular>
              {'오프라인' + (pendingWrites > 0 ? ` · 대기 ${pendingWrites}` : '')}
            </Txt>
          </View>
        ) : stalled ? (
          // A queued write the server keeps failing (details in 설정's error log); it keeps retrying.
          <View style={styles.offline} accessibilityLiveRegion="polite">
            <Icon name="cloud-off" size={12} color={colors.textFaint} />
            <Txt variant="caption" tone="muted">동기화 지연</Txt>
          </View>
        ) : null}
        <View style={[styles.bar, { height: TAB_BAR_HEIGHT + insets.bottom, paddingBottom: insets.bottom }]} accessibilityRole="tablist">
          {routes.map((route) => {
            const focused = route.key === focusedKey;
            const label = descriptors[route.key]?.options.title ?? route.name;
            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: focused }}
                style={({ pressed }) => [
                  styles.tab,
                  pressed && !reduced && styles.tabPressed,
                ]}
                onPress={() => {
                  userNavigatedRef.current = true;
                  startupSettledRef.current = true;
                  const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                  if (focused) {
                    haptic.tap();
                    emitTabReselect(route.name);
                  } else if (!event.defaultPrevented) {
                    haptic.tap();
                    if (isTabName(route.name)) {
                      AsyncStorage.setItem(LAST_TAB_KEY, route.name).catch(() => {});
                    }
                    navigateToTab(route.key);
                  }
                }}>
                <View style={styles.tabInner}>
                  <View>
                    <Icon name={TAB_ICONS[route.name as TabName] ?? 'circle'} size={20} color={focused ? colors.accentText : colors.textFaint} />
                    {route.name === 'index' ? <TodayBadge /> : null}
                    {route.name === 'rpg' ? <RpgBadge /> : null}
                    {route.name === 'focus' ? <FocusRunningDot /> : null}
                  </View>
                  <Txt
                    variant="caption"
                    tone={focused ? 'accent' : 'faint'}
                    numberOfLines={1}
                    style={[styles.tabLabel, focused && styles.tabLabelFocused]}>
                    {label}
                  </Txt>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export default function TabsLayout() {
  // Loads the profile once per session, which also sets a new account's time zone.
  useProfile();
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <TabBar {...props} />}>
      <Tabs.Screen name="index" options={{ title: TAB_LABELS.index }} />
      <Tabs.Screen name="rpg" options={{ title: TAB_LABELS.rpg }} />
      <Tabs.Screen name="inbox" options={{ title: TAB_LABELS.inbox }} />
      <Tabs.Screen name="upcoming" options={{ title: TAB_LABELS.upcoming }} />
      <Tabs.Screen name="habits" options={{ title: TAB_LABELS.habits }} />
      <Tabs.Screen name="focus" options={{ title: TAB_LABELS.focus }} />
      <Tabs.Screen name="diary" options={{ title: TAB_LABELS.diary }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  // With fewer tabs each one stops growing at a comfortable width and the row stays centred.
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  tab: { flex: 1, maxWidth: 112, alignItems: 'center', justifyContent: 'center', height: TAB_BAR_HEIGHT },
  tabInner: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  tabLabel: { fontSize: 10, lineHeight: 12 },
  tabLabelFocused: { fontWeight: '700' },
  tabPressed: { transform: [{ scale: 0.92 }] },
  overdueDot: { position: 'absolute', top: -1, right: -5, width: 6, height: 6, borderRadius: 3 },
  focusDot: {
    position: 'absolute', top: -2, right: -4, width: 8, height: 8, borderRadius: 4, borderWidth: 1.5,
  },
  offline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 6 },
});
