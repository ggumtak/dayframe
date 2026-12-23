import { useRef } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, type IconName, Txt } from '@/components/ui';
import type { TodayTimeSlot } from '@/features/tasks/todayList';
import { haptic } from '@/lib/haptics';
import { CARD_GAP, CARD_INSET, radius, useTheme } from '@/theme';

export type TodayTimeCounts = Record<TodayTimeSlot, number>;

const TIME_TABS: readonly { slot: TodayTimeSlot; label: string; icon?: IconName }[] = [
  { slot: 'all', label: '전체' },
  { slot: 'morning', label: '오전', icon: 'sunrise' },
  { slot: 'afternoon', label: '오후', icon: 'sun' },
  { slot: 'evening', label: '저녁', icon: 'moon' },
];

const TAB_HIT_SLOP = { top: 4, bottom: 4, left: 0, right: 0 } as const;

/**
 * Unmistakable segmented time-of-day bar (`전체 · 오전 · 오후 · 저녁`) for 할 일's list view.
 * Each tab shows its optional time icon, concise label, and live item count within a single 360 dp row.
 */
export function TodayTimeTabs({
  value,
  counts,
  includesHabits,
  previews,
  onChange,
  onAdd,
  onQuickMenu,
  condensed = false,
}: {
  value: TodayTimeSlot;
  counts: TodayTimeCounts;
  includesHabits: boolean;
  previews: TodayTimeCounts;
  onChange: (slot: TodayTimeSlot) => void;
  onAdd?: () => void;
  onQuickMenu: () => void;
  condensed?: boolean;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width / Math.max(1, fontScale) < 380;
  const openedMenu = useRef(false);
  return (
    <View style={[styles.row, condensed && styles.condensedRow]}>
      <View
        accessibilityRole="tablist"
        style={[
          styles.track,
          condensed ? styles.flatTrack : { backgroundColor: colors.surfaceMuted },
        ]}>
        {TIME_TABS.map((tab) => {
          const active = tab.slot === value;
          const count = counts[tab.slot];
          const preview = previews[tab.slot];
          return (
            <Pressable
              key={tab.slot}
              accessibilityRole="tab"
              aria-selected={active}
              accessibilityLabel={tab.label + (includesHabits ? ', 할 일과 습관 ' : ', 할 일 ') + count + '개' + (preview ? ', 반복 예정 ' + preview + '개' : '')}
              hitSlop={TAB_HIT_SLOP}
              onPress={() => {
                if (active) return;
                haptic.tap();
                onChange(tab.slot);
              }}
              style={({ pressed }) => [
                styles.tab, condensed && styles.flatTab,
                {
                  backgroundColor: !condensed && active ? colors.surface : 'transparent',
                  borderColor: condensed ? (active ? colors.accent : 'transparent') : (active ? colors.border : 'transparent'),
                  opacity: pressed && !active ? 0.65 : 1,
                },
              ]}>
              {tab.icon && !condensed && !compact && count < 10 && (count > 0 || !preview) ? (
                <Icon
                  name={tab.icon}
                  size={13}
                  color={active ? colors.accentText : colors.textFaint}
                />
              ) : null}
              <Txt
                variant={active ? 'smallStrong' : 'small'} maxFontSizeMultiplier={1.25}
                tone={active ? 'accent' : 'muted'}
                numberOfLines={1}>
                {tab.label}
              </Txt>
              {count > 0 || preview ? (
                <Txt
                  variant={active ? 'metaStrong' : 'meta'}
                  tone={active ? 'accent' : 'faint'}
                  tabular
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.25} adjustsFontSizeToFit style={styles.count}>
                  {count || '↻' + preview}
                </Txt>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {onAdd ? (
        <Pressable
          accessibilityRole="button" accessibilityLabel="할 일 빠른 추가" accessibilityHint="길게 눌러 빠른 실행 메뉴 열기"
          // A fast tap can end before the web press-in delay. Reset on contact so the
          // previous hold only suppresses its own click, never the next tap.
          onTouchStart={Platform.OS === 'web' ? () => { openedMenu.current = false; } : undefined}
          onPress={() => { haptic.light(); onAdd(); }}
          onLongPress={() => { openedMenu.current = true; haptic.medium(); onQuickMenu(); }}
          // Touch browsers otherwise send a click to the newly opened sheet's backdrop on release.
          onTouchEnd={Platform.OS === 'web' ? (event) => { if (openedMenu.current && event.cancelable) event.preventDefault(); } : undefined}
          style={({ pressed }) => [styles.addTarget, condensed && styles.compactAddTarget, pressed && { opacity: 0.72 }]}>
          <View pointerEvents="none" style={[styles.addVisual, condensed && styles.compactAddVisual, { backgroundColor: colors.accent }]}>
            <Icon name="plus" size={23} color={colors.onAccent} />
          </View>
        </Pressable>
      ) : <View style={condensed && styles.compactAddTarget} />}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, marginHorizontal: CARD_INSET, marginBottom: CARD_GAP },
  condensedRow: { marginHorizontal: 8, marginBottom: 2 },
  flatTrack: { padding: 0, gap: 1, borderRadius: 0 },
  flatTab: { minHeight: 44, borderRadius: 0, borderWidth: 0, borderBottomWidth: 2 },
  addTarget: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  compactAddTarget: { width: 48, height: 48 },
  addVisual: { width: 46, height: 46, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center' },
  compactAddVisual: { width: 44, height: 44, borderRadius: radius.md },
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flex: 1,
    padding: 3,
    borderRadius: radius.lg,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 2,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  count: { flexShrink: 1 },
});
