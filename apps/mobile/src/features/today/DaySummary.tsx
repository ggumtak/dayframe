import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { dayProgress } from '@/features/tasks/todayList';
import { formatDurationMinutes } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import { type TodayView, VIEW_LABELS } from './TodayMenu';

/** One line under the app bar: how much of the day is done, which opens 하루 한눈에, 지난 일 while there is any, and the other view. */
export function DaySummary({ view, other, onView, onOverview, dayLabel, remaining, done, estimatedMinutes, previews, overdue }: {
  view: TodayView;
  /** The view its button opens. Left out where that view already stands beside the list. */
  other?: TodayView;
  onView: (view: TodayView) => void;
  onOverview: () => void;
  dayLabel: string;
  remaining: number;
  done: number;
  estimatedMinutes: number;
  previews: number;
  /** In the list it unfolds the rows; the timeline and matrix have none, so there it opens their planning. */
  overdue?: { count: number; onPress: () => void; opensSheet?: boolean };
}) {
  const { colors } = useTheme();
  const progress = dayProgress(remaining, done);
  const title = remaining ? `${remaining}개 남음` : done ? '모두 완료' : previews ? `반복 예정 ${previews}개` : '할 일 없음';
  const spoken = progress === null ? `${dayLabel}, ${title}`
    : `${dayLabel} 진행, ${title}, ${done}개 완료` + (estimatedMinutes > 0 ? ' · 예상 ' + formatDurationMinutes(estimatedMinutes) : '');
  // An empty day already says so where its rows would be.
  const shown = view === 'matrix' ? VIEW_LABELS.matrix.label
    : progress !== null ? `${done}/${remaining + done} 완료` : previews ? title : '';
  return (
    <View style={styles.line}>
      <Pressable accessibilityRole="button" accessibilityLabel={['하루 한눈에', view === 'matrix' ? shown : '', spoken].filter(Boolean).join(', ')}
        onPress={() => { haptic.tap(); onOverview(); }} style={({ pressed }) => [styles.day, pressed && styles.pressed]}>
        {shown ? <Txt variant="smallStrong" tabular>{shown}</Txt> : null}
        <View style={styles.door}>
          <Txt variant={shown ? 'small' : 'smallStrong'} tone="muted">하루 한눈에</Txt>
          <Icon name="chevron-right" size={13} color={colors.textMuted} />
        </View>
      </Pressable>
      {overdue?.count ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`지난 할 일 ${overdue.count}개 ${overdue.opensSheet ? '정리' : '펼치기'}`}
          aria-expanded={overdue.opensSheet ? undefined : false} onPress={() => { haptic.tap(); overdue.onPress(); }}
          style={({ pressed }) => [styles.past, pressed && styles.pressed]}>
          <Txt variant="smallStrong" tone="danger" tabular>지난 일 {overdue.count}</Txt>
          <Icon name={overdue.opensSheet ? 'chevron-right' : 'chevron-down'} size={14} color={colors.danger} />
        </Pressable>
      ) : null}
      <View style={styles.gap} />
      {other ? (
        <Pressable accessibilityRole="button" accessibilityLabel={VIEW_LABELS[other].label + ' 보기'} hitSlop={6}
          onPress={() => { haptic.tap(); onView(other); }}
          style={({ pressed }) => [styles.view, { borderColor: colors.textMuted }, pressed && { backgroundColor: colors.surfaceMuted }]}>
          <Txt variant="smallStrong">{VIEW_LABELS[other].label}</Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.lg, minHeight: 48, paddingHorizontal: space.lg, paddingBottom: space.xs },
  day: { minHeight: 48, justifyContent: 'center' },
  door: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  past: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 48 },
  gap: { flex: 1 },
  view: { minHeight: 36, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.65 },
});
