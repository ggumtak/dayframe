import { useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import Svg, { Circle } from 'react-native-svg';

import { useSortableRow } from '@/components/SortableList';
import { Icon, SectionCard, Txt, useRowBackground } from '@/components/ui';
import { periodProgress, useHabitActions, type useHabitDetails, useHabits } from '@/data/habits';
import { minutesLabel, normalizePomodoro } from '@/features/routineRun/durations';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Habit, HabitLog } from '@/lib/shared';
import { space, type, useTheme } from '@/theme';

import { WAKE } from './chain';
import { checkInLabel, checkInMessage, habitDateLabel, nextCheckIn } from './checkIn';
import { habitLook, sharedNameIds, startDateLabel } from './display';
import { dayMet, dayTarget } from './goal';
import { HabitAdjustSheet, showHabitUndoToast } from './HabitCard';
import { HABIT_TIME_GROUPS, useHabitMetaMap } from './habitMeta';
import { habitTimeGroup } from './layout';
import { weekdaysLabel } from './schedule';

const SIZE = 40;
const STROKE = 1.5;
const R = (SIZE - STROKE * 2) / 2;
const LENGTH = 2 * Math.PI * R;

const ROW_MARK_SIZE = 21;
const ROW_MARK_STROKE = 2;
const ROW_MARK_R = (ROW_MARK_SIZE - ROW_MARK_STROKE) / 2;
const ROW_MARK_CIRC = 2 * Math.PI * ROW_MARK_R;

/**
 * One habit as a 40 px circle: its emoji (or first letter) inside a ring. A thin `control` ring while nothing is
 * logged, an arc for a partial day, and a check mark once today is complete.
 */
function HabitCircle({ habit, emoji, ratio, settled, weeklyGoalMet, readOnly, onPress, onLongPress }: {
  habit: Habit; emoji?: string; ratio: number; settled: boolean; weeklyGoalMet: boolean; readOnly: boolean; onPress: () => void;
  onLongPress: () => void;
}) {
  const { colors } = useTheme();
  const ring = useRowBackground();
  const c = SIZE / 2;
  return (
    <Pressable
      accessibilityRole="checkbox" aria-checked={settled || (ratio > 0 ? 'mixed' : false)}
      accessibilityLabel={readOnly ? habit.name : checkInLabel(habit, settled, weeklyGoalMet)}
      accessibilityState={{ disabled: readOnly }} disabled={readOnly}
      hitSlop={4} onPress={onPress} onLongPress={onLongPress} delayLongPress={350}
      style={({ pressed }) => [styles.habit, { opacity: readOnly ? 0.55 : pressed ? 0.7 : 1 }]}>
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
      <Txt variant="smallStrong" numberOfLines={2} style={styles.habitName}>{habit.name}</Txt>
      {weeklyGoalMet ? <Txt variant="caption" tone="muted">주간 달성</Txt> : null}
    </Pressable>
  );
}

/** How one habit stands on its day, and what a tap and a hold do to it (TodayHabits, 오늘's mixed list). */
export interface HabitDay {
  habit: Habit;
  date: string;
  settled: boolean;
  /** Quiet meta on a list row (chain, duration, weekdays, multi-count/weekly, time group); empty for plain daily rows. */
  countLabel: string;
  /** Dedicated progress/goal pill (`3/8회`, `주 2/3회`) pinned on the right so long titles never truncate it. */
  goalLabel: string;
  /** Quiet secondary metadata (`기상 후 · 25분 · 평일`) shown beneath the title when present. */
  metaLabel: string;
  emoji?: string;
  todayCount: number;
  ratio: number;
  weeklyGoalMet: boolean;
  /** A tap: check in (with 실행 취소), or the adjust sheet for a multi-count habit already met. */
  press: () => void;
  /** A hold: HabitAdjustSheet (set today's count, skip, undo). */
  adjust: () => void;
  /** A day ahead (할 일 on a later date): shown, not checked in. */
  readOnly: boolean;
}

/**
 * Each habit's day (`days`, keyed by habit id, in the habits' order) and the one HabitAdjustSheet they share (`sheet`,
 * to be rendered once). A habit whose time zone has no date yet is left out.
 */
export function useHabitDays(
  habits: Habit[], details: ReturnType<typeof useHabitDetails>, dates: ReadonlyMap<string, string>, readOnly = false,
) {
  const { data: allHabits } = useHabits();
  const habitMeta = useHabitMetaMap();
  const { startOfWeek, dayStartHour } = usePersonalPrefs();
  const actions = useHabitActions();
  const [adjusting, setAdjusting] = useState<{ habit: Habit; date: string; todayLog?: HabitLog } | null>(null);

  const universe = allHabits ?? habits;
  const nameById = new Map(universe.map((item) => [item.id, item.name]));
  const knownIds = new Set(universe.map((item) => item.id));
  const twins = sharedNameIds(habits);
  const currentYear = Temporal.Now.plainDateISO().year;

  const days = new Map<string, HabitDay>();
  for (const habit of habits) {
    const date = dates.get(habit.timezone);
    if (!date) continue;
    const logs = details.get(habit.id)?.logs ?? [];
    const todayLog = logs.find((log) => log.log_date === date);
    const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
    const weekly = habit.cadence === 'weekly';
    const progress = weekly ? periodProgress(habit, logs, date, startOfWeek) : todayCount;
    const settled = dayMet(habit, todayLog);
    const isMultiDaily = !weekly && habit.target_count > 1;
    const dateLabel = habitDateLabel(date, logicalToday(habit.timezone, dayStartHour).toString());
    // A long press opens the same sheet as on the habit card: set today's count, skip, or undo a check-in.
    const adjust = () => {
      if (readOnly) return;
      haptic.medium();
      setAdjusting({ habit, date, todayLog });
    };
    const press = () => {
      if (readOnly) return;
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
      showHabitUndoToast(checkInMessage(habit, progress, next.count, dateLabel), () => {
        actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
      });
    };

    const meta = habitMeta[habit.id];
    const emoji = habitLook(habit.name, meta).emoji;
    const chainPart = meta?.after === WAKE
      ? '기상 후'
      : meta?.after && nameById.has(meta.after)
        ? `↳ ${nameById.get(meta.after)}`
        : '';
    const pomodoro = meta?.pomodoro ? normalizePomodoro(meta.pomodoro) : null;
    const durationPart = pomodoro
      ? `${pomodoro.focus}/${pomodoro.rest} 뽀모도로`
      : meta?.minutes
        ? minutesLabel(meta.minutes)
        : '';
    const weekdays = weekdaysLabel(meta?.weekdays, startOfWeek);
    // A day ahead has no progress to show: only how often, never a misleading 0/1.
    const goalLabel = readOnly ? (weekly ? `주 ${habit.target_count}회` : isMultiDaily ? `${habit.target_count}회` : '')
      : weekly ? `주 ${Math.min(progress, habit.target_count)}/${habit.target_count}회`
        : isMultiDaily ? `${todayCount}/${habit.target_count}회` : '';
    const group = habitTimeGroup(habit.id, (id) => habitMeta[id], knownIds);
    const groupLabel = group !== 'anytime' ? HABIT_TIME_GROUPS.find((item) => item.key === group)?.label ?? '' : '';
    const twinPart = twins.has(habit.id) ? (groupLabel || startDateLabel(habit.start_date, currentYear)) : '';
    const timePart = !chainPart && !twinPart ? groupLabel : '';
    const metaLabel = [chainPart, durationPart, weekdays, twinPart, timePart].filter(Boolean).join(' · ');

    days.set(habit.id, {
      habit, date, settled, emoji, todayCount, ratio: todayCount / dayTarget(habit),
      goalLabel,
      metaLabel,
      countLabel: [metaLabel, goalLabel].filter(Boolean).join(' · '),
      weeklyGoalMet: weekly && progress >= habit.target_count, press, adjust, readOnly,
    });
  }

  const adjustingLog = adjusting
    ? (details.get(adjusting.habit.id)?.logs ?? []).find((log) => log.log_date === adjusting.date)
    : undefined;
  const sheet = (
    <HabitAdjustSheet
      visible={!!adjusting}
      onClose={() => setAdjusting(null)}
      habit={adjusting?.habit ?? null}
      date={adjusting?.date ?? ''}
      todayLog={adjustingLog}
    />
  );
  return { days, sheet, habitMeta };
}

/**
 * A habit as a row of 오늘's list, laid out like a task row of 오늘 (TaskRow, variant today): 22 dp mark slot, 44 dp, inset
 * hairline under the title, the title in the task face and a done title in the faint grey. The mark stays a ring
 * (DESIGN.md) and shows a subtle progress arc for partially completed multi-count habits. In a `SortableList` leave
 * out `onLongPress`: the list's hold takes its place.
 */
export function HabitListRow({ day, isLast, hairlineAbove = false, onLongPress }: {
  day: HabitDay; isLast: boolean; hairlineAbove?: boolean; onLongPress?: () => void;
}) {
  const { colors, taskTitleFace } = useTheme();
  const rowBackground = useRowBackground();
  const { pressBlocked } = useSortableRow();
  const { habit, settled, todayCount, ratio, readOnly, goalLabel, metaLabel } = day;
  const showArc = !settled && !readOnly && ratio > 0;
  const half = ROW_MARK_SIZE / 2;

  return (
    <Pressable
      accessibilityRole="checkbox" accessibilityLabel={readOnly ? habit.name : checkInLabel(habit, settled, day.weeklyGoalMet)}
      accessibilityState={{ checked: settled ? true : todayCount > 0 ? 'mixed' : false, disabled: readOnly }}
      onPress={() => {
        if (!pressBlocked()) day.press();
      }}
      onLongPress={onLongPress} delayLongPress={350}
      style={({ pressed }) => [styles.listRow, { backgroundColor: pressed ? colors.surfaceMuted : rowBackground }]}>
      <View style={[styles.listMark, readOnly && styles.readOnly]}>
        {settled ? (
          <Icon name="check-circle" size={ROW_MARK_SIZE} color={colors.accent} />
        ) : showArc ? (
          <Svg width={ROW_MARK_SIZE} height={ROW_MARK_SIZE}>
            <Circle cx={half} cy={half} r={ROW_MARK_R} fill="none" stroke={colors.border} strokeWidth={ROW_MARK_STROKE} />
            <Circle
              cx={half}
              cy={half}
              r={ROW_MARK_R}
              fill="none"
              stroke={colors.accent}
              strokeWidth={ROW_MARK_STROKE}
              strokeLinecap="round"
              strokeDasharray={`${ROW_MARK_CIRC * Math.min(1, ratio)} ${ROW_MARK_CIRC}`}
              transform={`rotate(-90 ${half} ${half})`}
            />
          </Svg>
        ) : (
          <Icon name="circle" size={ROW_MARK_SIZE} color={colors.control} />
        )}
      </View>
      <View
        style={[
          styles.listBody,
          { borderColor: colors.border },
          isLast && { borderBottomWidth: 0 },
          hairlineAbove && { borderTopWidth: StyleSheet.hairlineWidth },
        ]}>
        <View style={styles.listContent}>
          <View style={styles.listTopRow}>
            <View style={styles.listTitleWrap}>
              {day.emoji ? (
                <Text accessible={false} importantForAccessibility="no" allowFontScaling={false} style={styles.listEmoji}>
                  {day.emoji}
                </Text>
              ) : null}
              <Text
                numberOfLines={1}
                style={[
                  type.taskTitle as TextStyle, taskTitleFace, styles.listTitle,
                  { color: settled || readOnly ? colors.textFaint : colors.text },
                  settled && { textDecorationLine: 'line-through' },
                ]}>
                {habit.name}
              </Text>
            </View>
            {goalLabel ? (
              <Txt
                variant="smallStrong"
                tone={!readOnly && !settled && (todayCount > 0 || day.weeklyGoalMet) ? 'accent' : 'muted'}
                tabular
                style={styles.listGoal}>
                {goalLabel}
              </Txt>
            ) : null}
          </View>
          {metaLabel ? (
            <Txt variant="meta" tone="faint" numberOfLines={1}>{metaLabel}</Txt>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

/**
 * Today's habits in 오늘: a "습관" card with one row of circles, scrolling sideways when they overflow, or with
 * `asList` one row per habit that reads as part of the task list (the grouped views; the flat list mixes them into its
 * own sortable rows, TodayList). A tap checks in exactly as the habit card does (with 실행 취소); a long press opens
 * HabitAdjustSheet, as on the card. Nothing when there are no habits.
 */
export function TodayHabits({ habits, details, dates, asList = false, afterTasks = false, readOnly = false }: {
  habits: Habit[];
  /** A day ahead: the habits are shown, not checked in. */
  readOnly?: boolean;
  details: ReturnType<typeof useHabitDetails>;
  dates: ReadonlyMap<string, string>;
  asList?: boolean;
  /** As list rows right under task rows in the same card: a hairline above the first, where the last task has none. */
  afterTasks?: boolean;
}) {
  const { days, sheet, habitMeta } = useHabitDays(habits, details, dates, readOnly);

  if (!habits.length) return null;

  const shown = habits.map((habit) => days.get(habit.id)).filter((day): day is HabitDay => !!day);
  const doneCount = shown.filter((day) => day.settled).length;
  const rows = shown.map((day, index) => asList ? (
    <HabitListRow
      key={day.habit.id} day={day} isLast={index === shown.length - 1} hairlineAbove={index === 0 && afterTasks}
      onLongPress={day.adjust} />
  ) : (
    <HabitCircle key={day.habit.id} habit={day.habit} emoji={habitLook(day.habit.name, habitMeta[day.habit.id]).emoji}
      ratio={day.ratio} settled={day.settled} weeklyGoalMet={day.weeklyGoalMet} readOnly={day.readOnly}
      onPress={day.press} onLongPress={day.adjust} />
  ));

  // As list rows they belong to the card around them (오늘 할 일); as circles they are a card of their own.
  if (asList) return <View>{rows}{sheet}</View>;
  return (
    <SectionCard title="습관" count={shown.length > 0 ? (readOnly ? shown.length : `${doneCount}/${shown.length}`) : undefined}>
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
    flex: 1, minHeight: 44, justifyContent: 'center', paddingVertical: 10, paddingRight: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  listContent: { gap: 2, minWidth: 0 },
  listTopRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 0 },
  listTitleWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  listEmoji: { fontSize: 15, lineHeight: 20 },
  listTitle: { flex: 1 },
  listGoal: { flexShrink: 0 },
  readOnly: { opacity: 0.5 },
  habitName: { textAlign: 'center' },
  habit: { width: 84, gap: space.xs, alignItems: 'center' },
  circle: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  check: { position: 'absolute', right: 0, bottom: 0, width: 15, height: 15, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 18, lineHeight: 22, textAlign: 'center' },
});
