import { type Href, router, useSegments } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useSession } from '@/data/session';
import { useProjects, useTags, useTasks } from '@/data/tasks';
import { activeDrawerKey, type DrawerItem, drawerSections, type DrawerTarget, formatTagQuery } from '@/features/drawer/model';
import { closeDrawer, isFoldOpen, setFoldOpen, useDrawerOpen } from '@/features/drawer/store';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { usePreference } from '@/features/settings/accountPreferences';
import { useTabBarConfig } from '@/features/settings/tabBarStore';
import { listColor } from '@/features/tasks/listColors';
import { useProjectMetaMap } from '@/features/tasks/projectMeta';
import { useSavedFilters } from '@/features/tasks/savedFilters';
import { TagManageSheet } from '@/features/tasks/TagManageSheet';
import { onBack } from '@/lib/back';
import { haptic } from '@/lib/haptics';
import { elevation, radius, space, useMotion, useTheme } from '@/theme';

import { Divider, Icon, type IconName, Txt } from './ui';

const MAX_WIDTH = 320;
const OPEN_MS = 220;
const CLOSE_MS = 180;

/** Where a drawer row goes: the existing screens and their own ways in (route params the screens already read). */
function go(target: DrawerTarget) {
  const at = String(Date.now());
  switch (target.kind) {
    case 'upcoming':
      router.navigate('/upcoming');
      return;
    case 'matrix':
      router.navigate({ pathname: '/', params: { view: 'matrix', at } });
      return;
    case 'completed':
      router.push('/completed');
      return;
    case 'scope':
      // A tab stays registered when it is hidden from the tab bar, so this works without the 목록 tab too.
      router.navigate({ pathname: '/inbox', params: { scope: target.scope, at } });
      return;
    case 'tag': {
      const q = formatTagQuery(target.name);
      if (q) router.push({ pathname: '/search', params: { q } });
      return;
    }
  }
}

/**
 * The left drawer (DESIGN.md → Drawer), for going to a list: 계정 and 설정, 검색, the lists, then what is opened less often
 * (tags and saved filters folded). What the tab bar shows is not repeated here.
 * A JS overlay on Reanimated and gesture-handler (no native module): it slides in over a scrim from the ☰ button, and
 * closes on the scrim, a swipe to the left on the panel, Android back, Esc, and after every tap that navigates. Nothing
 * is mounted while it is closed, so it never takes a touch from the screen under it.
 */
export function AppDrawer() {
  const open = useDrawerOpen();
  const [rendered, setRendered] = useState(open);
  if (open && !rendered) setRendered(true);
  const hide = useCallback(() => setRendered(false), []);
  // Ensure transient drawer state never lingers across sign-out or shell remounts.
  useEffect(() => () => closeDrawer(), []);
  if (!rendered) return null;
  return <DrawerOverlay open={open} onHidden={hide} />;
}

function DrawerOverlay({ open, onHidden }: { open: boolean; onHidden: () => void }) {
  const { colors, isDark } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const width = Math.min(MAX_WIDTH, Math.round(windowWidth * 0.84));
  // 0 = hidden off the left edge, 1 = fully open.
  const progress = useSharedValue(0);
  const closingBySwipe = useRef(false);
  const openRef = useRef(open);
  const [managingTags, setManagingTags] = useState(false);
  if (!open && managingTags) setManagingTags(false);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    if (open) {
      closingBySwipe.current = false;
      progress.set(reduced ? 1 : withTiming(1, { duration: OPEN_MS }));
      return;
    }
    if (reduced) {
      progress.set(0);
      onHidden();
      return;
    }
    progress.set(withTiming(0, { duration: CLOSE_MS }, (finished) => {
      if (finished) scheduleOnRN(onHidden);
    }));
  }, [open, reduced, progress, onHidden]);

  // Android back closes the drawer before anything else (handlers added last run first).
  useEffect(() => {
    if (!open) return;
    return onBack(() => {
      closeDrawer();
      return true;
    }, true);
  }, [open]);

  useKeyHandler((event) => {
    if (matchesCombo(event, 'escape')) {
      if (!event.repeat) closeDrawer();
      return true;
    }
    // Trap hardware keys while the drawer is open so underlying screen/global shortcuts never fire behind it.
    return true;
  }, { priority: KEY_PRIORITY.sheet, enabled: open && !managingTags });

  // A swipe to the left anywhere on the drawer or scrim pushes it away; vertical moves stay with its scroll view.
  // Gesture builder methods register touch callbacks; refs are read only during touch events.
  /* eslint-disable react-hooks/refs */
  const swipe = useMemo(() => Gesture.Pan()
    .enabled(open && !managingTags)
    .runOnJS(true)
    .activeOffsetX(-14)
    .failOffsetY([-14, 14])
    .onBegin(() => {
      closingBySwipe.current = false;
    })
    .onUpdate((event) => {
      progress.set(Math.max(0, Math.min(1, 1 + event.translationX / Math.max(1, width))));
    })
    .onEnd((event, success) => {
      if (success && (event.translationX < -width * 0.3 || event.velocityX < -600)) {
        closingBySwipe.current = true;
        haptic.tap();
        closeDrawer();
      } else {
        progress.set(reduced ? 1 : withTiming(1, { duration: 140 }));
      }
    })
    .onFinalize((_event, success) => {
      if (!success && !closingBySwipe.current && openRef.current) {
        progress.set(reduced ? 1 : withTiming(1, { duration: 140 }));
      }
    }), [open, managingTags, width, progress, reduced]);
  /* eslint-enable react-hooks/refs */

  const scrim = useAnimatedStyle(() => ({ opacity: progress.value }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateX: (progress.value - 1) * width }] }));

  return (
    <>
      <GestureDetector gesture={swipe}>
        <View collapsable={false} style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'}>
          <Animated.View style={[StyleSheet.absoluteFill, scrim]}>
            <Pressable accessibilityRole="button" accessibilityLabel="메뉴 닫기" onPress={closeDrawer}
              style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]} />
          </Animated.View>
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.panel,
              {
                width, backgroundColor: colors.surfaceElevated, paddingTop: insets.top, paddingBottom: insets.bottom,
                borderRightColor: colors.border, borderRightWidth: isDark ? StyleSheet.hairlineWidth : 0,
              },
              elevation(colors, 2),
              panel,
            ]}>
            <DrawerContent onManageTags={() => setManagingTags(true)} />
          </Animated.View>
        </View>
      </GestureDetector>
      <TagManageSheet visible={managingTags} onClose={() => setManagingTags(false)} />
    </>
  );
}

function DrawerContent({ onManageTags }: { onManageTags: () => void }) {
  const { colors, isDark } = useTheme();
  const { account } = useSession();
  // The same cached queries the screens read: opening the drawer costs no request.
  const { data: tasks } = useTasks();
  const { data: projects } = useProjects();
  const { data: tags } = useTags();
  const projectMeta = useProjectMetaMap();
  const savedFilters = useSavedFilters();
  const { hidden } = useTabBarConfig();
  const segments = useSegments() as readonly string[];
  const listScope = usePreference('dayframe-list-scope');
  const todayView = usePreference('dayframe-today-view');

  const sections = useMemo(() => drawerSections({
    tasks: tasks ?? [], projects: projects ?? [], projectMeta, tags: tags ?? [], savedFilters, hiddenTabs: hidden,
  }), [tasks, projects, projectMeta, tags, savedFilters, hidden]);
  const knownScopes = useMemo(() => ({
    projectIds: projects ? new Set(projects.map((project) => project.id)) : undefined,
    filterIds: new Set(savedFilters.map((filter) => filter.id)),
  }), [projects, savedFilters]);
  const activeRoute = segments[0] === '(tabs)' ? (segments[1] ?? 'index') : segments[0];
  const active = activeDrawerKey(activeRoute, listScope, todayView, knownScopes);

  const pick = useCallback((target: DrawerTarget) => {
    haptic.tap();
    closeDrawer();
    go(target);
  }, []);
  const push = (href: Href) => {
    haptic.tap();
    closeDrawer();
    router.push(href);
  };

  const email = account?.email ?? '';
  const row = (item: DrawerItem) => (
    <DrawerRow
      key={item.key} item={item} active={item.key === active}
      iconColor={item.color ? listColor(item.color, isDark) : undefined}
      label={item.target.kind === 'tag' ? '@' + item.label : item.label}
      onPress={() => pick(item.target)} />
  );

  return (
    <>
      <View style={styles.top}>
        <Pressable
          accessibilityRole="button" accessibilityLabel={`계정, ${email || '계정'}`} onPress={() => push('/settings/account')}
          style={({ pressed }) => [styles.account, { opacity: pressed ? 0.6 : 1 }]}>
          <View style={[styles.avatar, { backgroundColor: colors.surfaceMuted }]}>
            <Txt variant="smallStrong">{email ? email[0].toUpperCase() : '?'}</Txt>
          </View>
          <Txt variant="small" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>{email || '계정'}</Txt>
        </Pressable>
        <Pressable
          accessibilityRole="button" accessibilityLabel="설정" onPress={() => push('/settings')}
          style={({ pressed }) => [styles.settings, pressed && { backgroundColor: colors.surfaceMuted }]}>
          <Icon name="settings" size={18} color={colors.textMuted} />
          <Txt variant="smallStrong">설정</Txt>
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button" accessibilityLabel="검색" onPress={() => push('/search')}
        style={({ pressed }) => [styles.search, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
        <Icon name="search" size={18} color={colors.textMuted} />
        <Txt variant="body" tone="muted">검색</Txt>
      </Pressable>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.heading}>
          <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ flex: 1 }}>목록</Txt>
          <Pressable
            accessibilityRole="button" accessibilityLabel="새 목록 추가"
            onPress={() => {
              haptic.tap();
              closeDrawer();
              router.navigate({ pathname: '/inbox', params: { create: '1', at: String(Date.now()) } });
            }}
            style={({ pressed }) => [styles.headingAction, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name="plus" size={16} color={colors.accentText} />
            <Txt variant="smallStrong" tone="accent">새 목록</Txt>
          </Pressable>
        </View>
        {sections.lists.map(row)}

        <Divider style={styles.divider} />
        {sections.more.map(row)}
        {sections.tags.length ? (
          <DrawerFold id="tags" icon="tag" title="태그" count={sections.tags.length}>
            {sections.tags.map(row)}
            <DrawerAction icon="edit-2" label="태그 관리" onPress={onManageTags} />
          </DrawerFold>
        ) : <DrawerAction icon="tag" label="태그 관리" strong onPress={onManageTags} />}
        {sections.filters.length ? (
          <DrawerFold id="filters" icon="filter" title="저장된 필터" count={sections.filters.length} startOpen={!!active?.startsWith('filter:')}>
            {sections.filters.map(row)}
          </DrawerFold>
        ) : null}
      </ScrollView>
    </>
  );
}

/** A group that waits behind its name and count. It stays as it was left until the app closes. */
function DrawerFold({ id, icon, title, count, startOpen, children }: {
  id: string; icon: IconName; title: string; count: number; startOpen?: boolean; children: ReactNode;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(() => isFoldOpen(id) || !!startOpen);
  return (
    <>
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${title} ${count}개 ${open ? '접기' : '펼치기'}`} accessibilityState={{ expanded: open }}
        onPress={() => {
          haptic.tap();
          setOpen(!open);
          setFoldOpen(id, !open);
        }}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
        <Icon name={icon} size={18} color={colors.textMuted} />
        <Txt variant="body" style={styles.rowLabel}>{title}</Txt>
        <View style={styles.foldEnd}>
          <Txt variant="small" tone="faint" tabular>{count}</Txt>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
        </View>
      </Pressable>
      {open ? <View style={styles.folded}>{children}</View> : null}
    </>
  );
}

function DrawerAction({ icon, label, strong, onPress }: { icon: IconName; label: string; strong?: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={icon} size={18} color={colors.textMuted} />
      <Txt variant="body" tone={strong ? 'default' : 'muted'} style={styles.rowLabel}>{label}</Txt>
    </Pressable>
  );
}

function DrawerRow({ item, label, active, iconColor, onPress }: {
  item: DrawerItem; label: string; active: boolean; iconColor?: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ selected: active }}
      accessibilityLabel={item.count ? `${label}, ${item.count}개` : label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: active ? colors.accentSoft : pressed ? colors.surfaceMuted : 'transparent' },
      ]}>
      <Icon name={item.icon as IconName} size={18} color={iconColor ?? (active ? colors.accentText : colors.textMuted)} />
      <Txt variant="body" numberOfLines={1} style={[styles.rowLabel, active && { color: colors.accentText, fontWeight: '600' }]}>
        {label}
      </Txt>
      {item.count ? <Txt variant="small" tone="faint" tabular>{item.count}</Txt> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute', left: 0, top: 0, bottom: 0,
    borderTopRightRadius: radius.card + 4, borderBottomRightRadius: radius.card + 4,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52, paddingLeft: space.md, paddingRight: space.sm },
  account: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, minWidth: 0 },
  avatar: { width: 32, height: 32, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  settings: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.sm },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, marginHorizontal: space.md, marginTop: space.xs,
    paddingHorizontal: space.md, borderRadius: radius.md,
  },
  scroll: { paddingVertical: space.sm, paddingHorizontal: space.sm },
  heading: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.md, minHeight: 44 },
  headingAction: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: space.sm },
  divider: { marginVertical: space.sm, marginHorizontal: space.md },
  foldEnd: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: -space.xs, marginRight: -space.xs },
  folded: { paddingLeft: space.xl },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.sm,
  },
  rowLabel: { flex: 1 },
});
