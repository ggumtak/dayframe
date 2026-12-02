import { useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import Svg, { Circle } from 'react-native-svg';

import { Icon, SectionCard, Txt, useRowBackground } from '@/components/ui';
import { periodProgress, useHabitActions, type useHabitDetails } from '@/data/habits';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { haptic } from '@/lib/haptics';
import type { Habit, HabitLog } from '@/lib/shared';
import { space, type, useTheme } from '@/theme';

import { checkInLabel, checkInMessage, nextCheckIn } from './checkIn';
import { dayMet, dayTarget } from './goal';
import { HabitAdjustSheet, showHabitUndoToast } from './HabitCard';
import { useHabitMetaMap } from './habitMeta';
import { weekdaysLabel } from './schedule';

const SIZE = 40;
const STROKE = 1.5;
const R = (SIZE - STROKE * 2) / 2;
const LENGTH = 2 * Math.PI * R;

/**
 * One habit as a 40 px circle: its emoji (or first letter) inside a ring. A thin `control` ring while nothing is
 * logged, an arc for a partial day, and a check mark once today is complete.
 */
function HabitCircle({ habit, emoji, ratio, settled, weeklyGoalMet, onPress, onLongPress }: {
  habit: Habit; emoji?: string; ratio: number; settled: boolean; weeklyGoalMet: boolean; onPress: () => void;
  onLongPress: () => void;
}) {
  const { colors } = useTheme();
  const ring = useRowBackground();
  const c = SIZE / 2;
  return (
    <Pressable
      accessibilityRole="checkbox" aria-checked={settled || (ratio > 0 ? 'mixed' : false)}
      accessibilityLabel={checkInLabel(habit, settled, weeklyGoalMet)}
      hitSlop={4} onPress={onPress} onLongPress={onLongPress} delayLongPress={350}
      style={({ pressed }) => [styles.habit, { opacity: pressed ? 0.7 : 1 }]}>
      <View style={styles.circle}>
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          {settled ? (
            <Circle cx={c} cy={c} r={R} fill={colors.accentRamp[0]} stroke={colors.accent} strokeWidth={STROKE} />
          ) : (
            <>
              <Circle cx={c} cy={c} r={R} fill="none" stroke={colors.control} strokeWidth={1} />
              {ratio > 0 ? (
                <Circle
                  cx={c} cy={c} r={R} fill="none" stroke={colors.accent} strokeWidth={STROKE * 1.4} strokeLinecap="round"
                  strokeDasharray={`${LENGTH * Math.min(1, ratio)} ${LENGTH}`} transform={`rotate(-90 ${c} ${c})`} />
              ) : null}
            </>
          )}
        </Svg>
        {emoji ? (
          <Text style={styles.emoji} allowFontScaling={false}>{emoji}</Text>
        ) : (
          <Text style={[type.smallStrong as TextStyle, { color: settled ? colors.text : colors.textMuted }]} allowFontScaling={false}>
            {Array.from(habit.name.trim())[0] ?? ''}
          </Text>
        )}
        {settled ? (
          <View pointerEvents="none" accessible={false}
            style={[styles.check, { backgroundColor: colors.accent, borderColor: ring }]}>
            <Icon name="check" size={10} color={colors.onAccent} />
          </View>
        ) : null}
      </View>
      <Txt variant="smallStrong" style={styles.habitName}>{habit.name}</Txt>
      {weeklyGoalMet ? <Txt variant="caption" tone="muted">주간 달성</Txt> : null}
    </Pressable>
  );
}

/**
 * Today's habits in 오늘: a "습관" card with one row of circles, scrolling sideways when they overflow, or with
 * `asList` one row per habit that reads as part of the task list. A tap checks in exactly as the habit card does
 * (with 실행 취소); a long press opens HabitAdjustSheet, as on the card. Nothing when there are no habits.
 */
export function TodayHabits({ habits, details, dates, asList = false, afterTasks = false }: {
  habits: Habit[];
  details: ReturnType<typeof useHabitDetails>;
  dates: ReadonlyMap<string, string>;
  asList?: boolean;
  /** As list rows right under task rows in the same card: a hairline above the first, where the last task has none. */
  afterTasks?: boolean;
}) {
  const { colors, taskTitleFace } = useTheme();
  const rowBackground = useRowBackground();
  const habitMeta = useHabitMetaMap();
  const { startOfWeek } = usePersonalPrefs();
  const actions = useHabitActions();
  const [adjusting, setAdjusting] = useState<{ habit: Habit; date: string; todayLog?: HabitLog } | null>(null);

  if (!habits.length) return null;

  const adjustingLog = adjusting
    ? (details.get(adjusting.habit.id)?.logs ?? []).find((log) => log.log_date === adjusting.date)
    : undefined;

  const rows = habits.map((habit, index) => {
    const date = dates.get(habit.timezone);
    if (!date) return null;
    const logs = details.get(habit.id)?.logs ?? [];
    const todayLog = logs.find((log) => log.log_date === date);
    const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
    const weekly = habit.cadence === 'weekly';
    const progress = weekly ? periodProgress(habit, logs, date) : todayCount;
    const settled = dayMet(habit, todayLog);
    const isMultiDaily = !weekly && habit.target_count > 1;
    // A long press opens the same sheet as on the habit card: set today's count, skip, or undo a check-in.
    const onLongPress = () => {
      haptic.medium();
      setAdjusting({ habit, date, todayLog });
    };
    const onPress = () => {
      if (isMultiDaily && settled) {
        haptic.tap();
        setAdjusting({ habit, date, todayLog });
        return;
      }
      const prevStatus = todayLog?.status ?? null;
      const prevCount = todayLog?.count ?? 0;
      const next = nextCheckIn(habit, todayCount, progress);
      if (next.reaches) haptic.success();
      else haptic.light();
      actions.setLog({ habitId: habit.id, date, status: next.status, count: next.count });
      showHabitUndoToast(checkInMessage(habit, progress, next.count), () => {
        actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
      });
    };
    if (asList) {
      // 요일 지정 shows in front (월·화 · 주 0/1회); a daily habit set to some weekdays reads 월·수·금, not 매일.
      const days = weekdaysLabel(habitMeta[habit.id]?.weekdays, startOfWeek);
      const goal = weekly ? `주 ${Math.min(progress, habit.target_count)}/${habit.target_count}회`
        : isMultiDaily ? `${todayCount}/${habit.target_count}회` : '';
      const count = [days, goal].filter(Boolean).join(' · ') || '매일';
      // Laid out like a task row of 오늘 (TaskRow, variant today): 22 dp mark slot, 44 dp, inset hairline under the
      // title, the title in the task face and a done title in the faint grey. The mark stays a ring (DESIGN.md).
      return (
        <Pressable
          key={habit.id} accessibilityRole="checkbox" accessibilityLabel={checkInLabel(habit, settled, weekly && progress >= habit.target_count)}
          accessibilityState={{ checked: settled ? true : todayCount > 0 ? 'mixed' : false }}
          onPress={onPress} onLongPress={onLongPress} delayLongPress={350}
          style={({ pressed }) => [styles.listRow, { backgroundColor: pressed ? colors.surfaceMuted : rowBackground }]}>
          <View style={styles.listMark}>
            <Icon name={settled ? 'check-circle' : 'circle'} size={21} color={settled ? colors.accent : colors.control} />
          </View>
          <View
            style={[
              styles.listBody,
              { borderColor: colors.border },
              index === habits.length - 1 && { borderBottomWidth: 0 },
              index === 0 && afterTasks && { borderTopWidth: StyleSheet.hairlineWidth },
            ]}>
            <Text
              numberOfLines={1}
              style={[
                type.taskTitle as TextStyle, taskTitleFace, styles.listTitle,
                { color: settled ? colors.textFaint : colors.text },
                settled && { textDecorationLine: 'line-through' },
              ]}>
              {habit.name}
            </Text>
            <Txt variant="small" tone="muted" tabular>{count}</Txt>
          </View>
        </Pressable>
      );
    }
    return <HabitCircle key={habit.id} habit={habit} emoji={habitMeta[habit.id]?.emoji}
      ratio={todayCount / dayTarget(habit)} settled={settled} weeklyGoalMet={weekly && progress >= habit.target_count}
      onPress={onPress} onLongPress={onLongPress} />;
  });

  const sheet = (
    <HabitAdjustSheet
      visible={!!adjusting}
      onClose={() => setAdjusting(null)}
      habit={adjusting?.habit ?? null}
      date={adjusting?.date ?? ''}
      todayLog={adjustingLog}
    />
  );

  // As list rows they belong to the card around them (오늘 할 일); as circles they are a card of their own.
  if (asList) return <View>{rows}{sheet}</View>;
  return (
    <SectionCard title="습관">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>{rows}</ScrollView>
      {sheet}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingHorizontal: space.lg, paddingTop: 2, paddingBottom: space.sm },
  listRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg },
  listMark: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center', marginRight: space.md },
  listBody: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingVertical: 11, paddingRight: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  listTitle: { flex: 1 },
  habitName: { textAlign: 'center' },
  habit: { width: 78, gap: space.xs, alignItems: 'center' },
  circle: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  check: { position: 'absolute', right: 0, bottom: 0, width: 15, height: 15, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 18, lineHeight: 22, textAlign: 'center' },
});
