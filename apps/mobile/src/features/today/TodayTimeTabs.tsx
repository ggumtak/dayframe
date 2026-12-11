import { Pressable, StyleSheet, View } from 'react-native';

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
  previews,
  onChange,
}: {
  value: TodayTimeSlot;
  counts: TodayTimeCounts;
  previews: TodayTimeCounts;
  onChange: (slot: TodayTimeSlot) => void;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.track,
        { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
      ]}>
      {TIME_TABS.map((tab) => {
        const active = tab.slot === value;
        const count = counts[tab.slot];
        const preview = previews[tab.slot];
        return (
          <Pressable
            key={tab.slot}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={tab.label + ', 할 일 ' + count + '개' + (preview ? ', 반복 예정 ' + preview + '개' : '')}
            hitSlop={TAB_HIT_SLOP}
            onPress={() => {
              if (active) return;
              haptic.tap();
              onChange(tab.slot);
            }}
            style={({ pressed }) => [
              styles.tab,
              {
                backgroundColor: active ? colors.surface : 'transparent',
                borderColor: active ? colors.accent : 'transparent',
                opacity: pressed && !active ? 0.65 : 1,
              },
            ]}>
            {tab.icon ? (
              <Icon
                name={tab.icon}
                size={13}
                color={active ? colors.accentText : colors.textFaint}
              />
            ) : null}
            <Txt
              variant={active ? 'smallStrong' : 'small'}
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
                style={styles.count}>
                {count || '↻' + preview}
              </Txt>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginHorizontal: CARD_INSET,
    marginBottom: CARD_GAP,
    padding: 3,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 4,
    borderRadius: radius.card - 3,
    borderWidth: 1,
  },
  count: { flexShrink: 0 },
});
