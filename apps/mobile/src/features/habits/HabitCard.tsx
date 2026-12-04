import { router } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { Button, Divider, Icon, IconButton, Row, Sheet, Txt, useOnCard } from '@/components/ui';
import { useHabitActions } from '@/data/habits';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { onWeekday } from '@/features/dayType/model';
import { minutesLabel, normalizePomodoro } from '@/features/routineRun/durations';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { logicalToday, Temporal, weekdayName, weekStart } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Habit, HabitLog, HabitLogStatus, HabitStats } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { WAKE } from './chain';
import { checkInLabel, checkInMessage, habitDateLabel, nextCheckIn } from './checkIn';
import { habitLook, startDateLabel } from './display';
import { dayMet, dayState, dayTarget, logsByDate, outsideHabit, periodProgress, weekDates } from './goal';
import type { HabitMeta } from './habitMeta';
import { weekdaysLabel } from './schedule';

const SIZE = 52;
const STROKE = 4;
const THIN = 1.5;
const DAY_CELL_HIT_SLOP = { top: 6, bottom: 6, left: 1, right: 1 } as const;

/** Shows a check-in toast with 1-tap Undo that restores the previous `{ status, count }`. */
export function showHabitUndoToast(
  message: string,
  restore: () => void,
) {
  showToast(message, {
    actionLabel: '실행 취소',
    onAction: () => {
      haptic.light();
      restore();
    },
  });
}

/**
 * Compact action & count adjustment sheet shared by HabitCard, TodayHabits, and keyboard menus.
 * Prevents accidental wipes on completed multi-count habits while keeping skip/freeze/focus discoverable.
 */
export function HabitAdjustSheet({
  visible,
  onClose,
  habit,
  date,
  todayLog,
  showNavigation = true,
}: {
  visible: boolean;
  onClose: () => void;
  habit: Habit | null;
  date: string;
  todayLog?: HabitLog;
  showNavigation?: boolean;
}) {
  const { colors } = useTheme();
  const { dayStartHour } = usePersonalPrefs();
  const actions = useHabitActions();
  const isMultiDaily = !!habit && habit.cadence === 'daily' && habit.target_count > 1;
  const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
  const isExcused = todayLog?.status === 'skipped' || todayLog?.status === 'frozen';
  const todayIso = habit ? logicalToday(habit.timezone, dayStartHour).toString() : '';
  const dateLabel = habit ? habitDateLabel(date, todayIso) : '오늘';
  const datePrefix = dateLabel === '오늘' ? '' : `${dateLabel} `;

  const commit = (
    nextStatus: HabitLogStatus | null,
    nextCount: number,
    message: string,
    closeAfter = true,
  ) => {
    if (!habit) return;
    const prevStatus = todayLog?.status ?? null;
    const prevCount = todayLog?.count ?? 0;
    if (closeAfter) onClose();
    actions.setLog({ habitId: habit.id, date, status: nextStatus, count: nextCount });
    showHabitUndoToast(message, () => {
      actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
    });
  };

  const bump = (delta: -1 | 1) => {
    if (!habit) return;
    // Never let `-` at 0 accidentally clear a 'skipped' or 'frozen' status; those are changed explicitly.
    if (delta < 0 && todayCount <= 0) return;
    const maxCount = Math.max(habit.target_count * 2, 99);
    const nextCount = Math.max(0, Math.min(maxCount, todayCount + delta));
    if (nextCount === todayCount) return;
    if (nextCount === 0) {
      haptic.light();
      commit(null, 0, `‘${habit.name}’ ${dateLabel} 기록을 초기화했습니다.`, false);
      return;
    }
    if (nextCount >= habit.target_count && todayCount < habit.target_count) haptic.success();
    else haptic.light();
    commit(
      'completed',
      nextCount,
      nextCount >= habit.target_count
        ? `‘${habit.name}’ ${datePrefix}${nextCount}/${habit.target_count}회 기록했습니다.`
        : `‘${habit.name}’ ${datePrefix}${nextCount}/${habit.target_count}회로 조절했습니다.`,
      false,
    );
  };

  const mark = (status: 'skipped' | 'frozen' | null) => {
    if (!habit) return;
    if (status === 'skipped') {
      haptic.tap();
      commit('skipped', 0, `‘${habit.name}’ ${dateLabel} 건너뛰었습니다.`);
    } else if (status === 'frozen') {
      haptic.tap();
      commit('frozen', 0, `‘${habit.name}’ ${dateLabel} 쉬어가기로 표시했습니다.`);
    } else {
      haptic.light();
      commit(null, 0, `‘${habit.name}’ ${dateLabel} 기록을 초기화했습니다.`);
    }
  };

  useKeyHandler(
    (event) => {
      if (event.editing || !habit) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) onClose();
        return true;
      }
      if (matchesCombo(event, '1') || matchesCombo(event, 's')) {
        if (!event.repeat) mark('skipped');
        return true;
      }
      if (matchesCombo(event, '2') || matchesCombo(event, 'f')) {
        if (!event.repeat) mark('frozen');
        return true;
      }
      if (matchesCombo(event, '0') || matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
        if (todayLog && !event.repeat) mark(null);
        return true;
      }
      if (isMultiDaily && (matchesCombo(event, '+') || matchesCombo(event, '='))) {
        if (!event.repeat) bump(1);
        return true;
      }
      if (isMultiDaily && matchesCombo(event, '-')) {
        if (!event.repeat) bump(-1);
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: visible && !!habit },
  );

  const sheetTitle = habit ? (dateLabel === '오늘' ? habit.name : `${habit.name} · ${dateLabel}`) : undefined;

  return (
    <Sheet visible={visible && !!habit} onClose={onClose} title={sheetTitle}>
      {habit ? (
        <View>
          {isMultiDaily ? (
            <View style={{ gap: space.sm, paddingBottom: space.sm }}>
              <View style={[styles.stepperBox, { backgroundColor: colors.surfaceMuted }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="기록 1회 줄이기"
                  accessibilityState={{ disabled: todayCount <= 0 }}
                  disabled={todayCount <= 0}
                  hitSlop={6}
                  onPress={() => bump(-1)}
                  style={({ pressed }) => [
                    styles.stepperBtn,
                    {
                      backgroundColor: colors.surface,
                      opacity: todayCount <= 0 ? 0.35 : pressed ? 0.7 : 1,
                    },
                  ]}>
                  <Icon name="minus" size={20} color={todayCount <= 0 ? colors.textFaint : colors.text} />
                </Pressable>
                <View style={{ alignItems: 'center', flex: 1, gap: 2 }}>
                  <Txt variant="title" tabular>{todayCount} / {habit.target_count}</Txt>
                  {isExcused ? (
                    <Txt variant="caption" tone="muted">
                      {todayLog?.status === 'skipped' ? '건너뜀' : '쉬어감'}
                    </Txt>
                  ) : null}
                </View>
                <IconButton
                  name="plus"
                  label="기록 1회 늘리기"
                  onPress={() => bump(1)}
                  color={colors.text}
                  style={{ backgroundColor: colors.surface }}
                />
              </View>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button
                  label="목표 채우기"
                  kind="secondary"
                  icon="check"
                  disabled={todayCount >= habit.target_count}
                  onPress={() => {
                    haptic.success();
                    commit('completed', habit.target_count, `‘${habit.name}’ ${dateLabel} 목표(${habit.target_count}회)를 채웠습니다.`);
                  }}
                  style={{ flex: 1, minHeight: 42 }}
                />
                <Button
                  label="초기화"
                  kind="secondary"
                  icon="rotate-ccw"
                  disabled={!todayLog}
                  onPress={() => mark(null)}
                  style={{ flex: 1, minHeight: 42 }}
                />
              </View>
              <Divider style={{ marginTop: space.xs }} />
            </View>
          ) : null}

          {showNavigation ? (
            <>
              <Row
                icon="clock"
                label="집중 시작"
                onPress={() => {
                  haptic.tap();
                  onClose();
                  router.navigate({
                    pathname: '/focus',
                    params: { habitId: habit.id, title: habit.name, autostart: '1', at: String(Date.now()) },
                  });
                }}
              />
              <Row
                icon="maximize-2"
                label="자세히 보기"
                onPress={() => {
                  haptic.tap();
                  onClose();
                  router.push({ pathname: '/habit/[id]', params: { id: habit.id } });
                }}
              />
              <Divider />
            </>
          ) : null}

          <Row
            icon="skip-forward"
            label="건너뛰기"
            trailing={todayLog?.status === 'skipped' ? <Icon name="check" size={16} color={colors.accentText} /> : undefined}
            onPress={() => mark('skipped')}
          />
          <Row
            icon="pause-circle"
            label="쉬어가기"
            trailing={todayLog?.status === 'frozen' ? <Icon name="check" size={16} color={colors.accentText} /> : undefined}
            onPress={() => mark('frozen')}
          />
          {!isMultiDaily && todayLog ? <Row icon="rotate-ccw" label="기록 지우기" onPress={() => mark(null)} /> : null}
        </View>
      ) : null}
    </Sheet>
  );
}

/** The check-in button: a ring that fills toward the goal and pops when it is reached. */
function CheckIn({ progress, target, done, onPress, onLongPress, label }: {
  progress: number; target: number; done: boolean; onPress: () => void; onLongPress: () => void; label: string;
}) {
  const { colors } = useTheme();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const r = (SIZE - STROKE) / 2;
  const thinR = (SIZE - THIN) / 2;
  const circumference = 2 * Math.PI * r;
  const ratio = Math.min(1, progress / target);
  return (
    <Pressable
      accessibilityRole="checkbox" aria-checked={done || (progress > 0 ? 'mixed' : false)}
      accessibilityLabel={label} accessibilityHint="길게 눌러 기록 조절이나 건너뛰기를 선택할 수 있습니다" hitSlop={6}
      delayLongPress={350}
      onLongPress={onLongPress}
      onPress={() => {
        scale.set(withSequence(withTiming(0.86, { duration: 80 }), withSpring(1, { damping: 8, stiffness: 300 })));
        onPress();
      }}>
      <Animated.View style={[{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }, style]}>
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          {done || ratio === 0 ? (
            // Done and empty are thin outlines (DESIGN rule 3: the FAB is the only filled accent control).
            <Circle cx={SIZE / 2} cy={SIZE / 2} r={thinR} stroke={done ? colors.accent : colors.control} strokeWidth={THIN} fill="none" />
          ) : (
            <>
              <Circle cx={SIZE / 2} cy={SIZE / 2} r={r} stroke={colors.border} strokeWidth={STROKE} fill="none" />
              <Circle
                cx={SIZE / 2} cy={SIZE / 2} r={r} stroke={colors.accent} strokeWidth={STROKE} fill="none" strokeLinecap="round"
                strokeDasharray={`${circumference * ratio} ${circumference}`} transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`} />
            </>
          )}
        </Svg>
        {done ? <Icon name="check" size={24} color={colors.accent} />
          : target > 1 ? <Txt variant="smallStrong" tone="muted" tabular>{progress}/{target}</Txt>
            : <Icon name="plus" size={20} color={colors.textMuted} />}
      </Animated.View>
    </Pressable>
  );
}

/**
 * One habit on the habits tab. Memoised: it re-renders when its habit, logs, stats or look change, or when
 * `date` (today in the habit's time zone, passed by the screen) rolls over, so a check-in always lands on
 * the current day.
 */
export const HabitCard = memo(function HabitCard({ habit, logs, stats, meta, date, focused, isLast, sharedName, parentName, indented }: {
  habit: Habit; logs: HabitLog[]; stats?: HabitStats; meta?: HabitMeta; date?: string; focused?: boolean;
  /** The last of its card: no hairline under it. */
  isLast?: boolean;
  /** Another habit has the same name: show when this one began, so the two can be told apart. */
  sharedName?: boolean;
  /** Name of the habit this one chains after (for a subtle ↳ cue). */
  parentName?: string;
  /** True when directly following its parent inside the same card: subtle title indent. */
  indented?: boolean;
}) {
  const { colors } = useTheme();
  const onCard = useOnCard();
  const prefs = usePersonalPrefs();
  const actions = useHabitActions();
  const [menu, setMenu] = useState(false);
  const activeDate = date ?? logicalToday(habit.timezone, prefs.dayStartHour).toString();
  const day = useMemo(() => Temporal.PlainDate.from(activeDate), [activeDate]);
  const byDate = useMemo(() => logsByDate(logs), [logs]);
  const todayLog = byDate.get(activeDate);
  const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
  const progress = useMemo(
    () => periodProgress(habit, logs, activeDate, prefs.startOfWeek),
    [habit, logs, activeDate, prefs.startOfWeek],
  );
  const done = dayMet(habit, todayLog);
  const weekly = habit.cadence === 'weekly';
  const weeklyGoalMet = weekly && progress >= habit.target_count;
  const isMultiDaily = !weekly && habit.target_count > 1;
  // Respect the user's preferred week start on the 7-day strip; future days stay dimmed.
  const week = useMemo(() => weekDates(weekStart(day, prefs.startOfWeek)), [day, prefs.startOfWeek]);
  const streak = stats?.current_streak ?? 0;
  const look = habitLook(habit.name, meta);
  const streakText = streak > 1 ? `${streak}${weekly ? '주' : '일'} 연속` : '';
  const isExcused = todayLog?.status === 'skipped' || todayLog?.status === 'frozen';
  const hasStatusRow = weekly || isExcused || !!streakText;
  const weekdayText = weekdaysLabel(meta?.weekdays, prefs.startOfWeek);
  const chainText = meta?.after === WAKE ? '기상 후' : parentName ? `↳ ${parentName} 다음` : '';
  const pomodoro = meta?.pomodoro ? normalizePomodoro(meta.pomodoro) : null;
  const durationText = pomodoro
    ? `${pomodoro.focus}/${pomodoro.rest} 뽀모도로`
    : meta?.minutes
      ? minutesLabel(meta.minutes)
      : '';
  const quietMeta = [
    chainText,
    durationText,
    meta?.appLabel ?? '',
    weekdayText,
    sharedName ? startDateLabel(habit.start_date, day.year) : '',
  ].filter(Boolean).join(' · ');

  const checkIn = () => {
    // Protect completed multi-count habits from accidental wipe to 0: open the adjust sheet instead.
    if (isMultiDaily && done) {
      haptic.tap();
      setMenu(true);
      return;
    }
    const prevStatus = todayLog?.status ?? null;
    const prevCount = todayLog?.count ?? 0;
    const next = nextCheckIn(habit, todayCount, progress);
    if (next.reaches) haptic.success();
    else haptic.light();
    actions.setLog({ habitId: habit.id, date: activeDate, status: next.status, count: next.count });
    showHabitUndoToast(checkInMessage(habit, progress, next.count), () => {
      actions.setLog({ habitId: habit.id, date: activeDate, status: prevStatus, count: prevCount });
    });
  };

  return (
    <>
      <Pressable
        accessibilityRole="button" accessibilityLabel={habit.name + ' 자세히 보기'}
        onPress={() => router.push({ pathname: '/habit/[id]', params: { id: habit.id } })}>
        <View
          style={[
            styles.card, { borderBottomColor: colors.border }, onCard && styles.onCard, isLast && { borderBottomWidth: 0 },
            focused && { backgroundColor: colors.surfaceMuted },
          ]}>
          <View style={styles.leftCol}>
            <View style={{ gap: 4 }}>
              <View style={[styles.titleRow, indented && styles.indented]}>
                {look.emoji ? (
                  <Txt accessible={false} importantForAccessibility="no" allowFontScaling={false} style={styles.emoji}>{look.emoji}</Txt>
                ) : null}
                <Txt variant="bodyStrong" numberOfLines={1} style={styles.titleText}>{habit.name}</Txt>
              </View>
              {hasStatusRow ? (
                <View style={[styles.statusRow, indented && styles.indented]}>
                  {weekly ? (
                    weeklyGoalMet ? (
                      <View style={[styles.statusBadge, { backgroundColor: colors.accentSoft }]}>
                        <Icon name="check" size={11} color={colors.accentText} />
                        <Txt variant="metaStrong" tone="accent" tabular>{`이번 주 ${progress}/${habit.target_count}회`}</Txt>
                      </View>
                    ) : (
                      <Txt variant="meta" tone="muted" tabular>{`이번 주 ${progress}/${habit.target_count}회`}</Txt>
                    )
                  ) : null}
                  {/* Skipped or rested today: off 오늘's list (schedule.ts), so say so clearly here. */}
                  {isExcused ? (
                    <View style={[styles.statusBadge, { backgroundColor: colors.surfaceMuted }]}>
                      <Icon name={todayLog.status === 'skipped' ? 'skip-forward' : 'pause'} size={10} color={colors.textMuted} />
                      <Txt variant="meta" tone="muted">{todayLog.status === 'skipped' ? '건너뜀' : '쉬어감'}</Txt>
                    </View>
                  ) : null}
                  {streakText ? (
                    <View style={styles.streakBadge} accessible accessibilityLabel={streakText}>
                      <Icon name="trending-up" size={12} color={colors.textFaint} />
                      <Txt variant="meta" tone="faint" tabular>{streakText}</Txt>
                    </View>
                  ) : null}
                </View>
              ) : null}
              {quietMeta ? (
                <Txt variant="meta" tone="faint" numberOfLines={1} style={indented ? styles.indented : undefined}>
                  {quietMeta}
                </Txt>
              ) : null}
            </View>
            <View style={styles.weekStrip}>
              {week.map((item) => {
                const log = byDate.get(item.toString());
                const outside = outsideHabit(habit, item, day);
                const isToday = item.equals(day);
                // A weekday it is not set for (요일 지정) is quiet, not a miss; it can still be logged.
                const unscheduled = !outside && !log && !onWeekday(meta?.weekdays, item.toString());
                // A day short of a daily goal (2 of 4) is lighter than a day that met it.
                const state = dayState(habit, log);
                const met = state === 'met';
                // One accent ramp: met is full accent, partial lighter; frozen soft accent border, skipped dashed muted outline.
                const fill = met
                  ? colors.accent
                  : state === 'partial'
                    ? colors.accentRamp[1]
                    : state === 'frozen'
                      ? colors.accentSoft
                      : state === 'skipped'
                        ? 'transparent'
                        : colors.surfaceMuted;
                const dotBorder = isToday
                  ? { borderWidth: 1.5, borderColor: colors.text }
                  : state === 'skipped'
                    ? { borderWidth: 1.5, borderStyle: 'dashed' as const, borderColor: colors.control }
                    : state === 'frozen'
                      ? { borderWidth: 1, borderColor: colors.accentRamp[1] }
                      : null;
                // Tapping a day sets or clears its record, so a forgotten yesterday is fixed right here.
                return (
                  <Pressable
                    key={item.toString()} disabled={outside} hitSlop={DAY_CELL_HIT_SLOP}
                    accessibilityRole="button" accessibilityLabel={`${item.month}월 ${item.day}일 ${met ? '기록 지우기' : '기록하기'}`}
                    onPress={() => {
                      haptic.light();
                      const prevStatus = log?.status ?? null;
                      const prevCount = log?.count ?? 0;
                      const targetDate = item.toString();
                      actions.setLog({
                        habitId: habit.id, date: targetDate, status: met ? null : 'completed', count: met ? 0 : weekly ? 1 : habit.target_count,
                      });
                      const dateText = isToday ? '오늘' : `${item.month}월 ${item.day}일`;
                      showHabitUndoToast(`${dateText} 기록을 ${met ? '지웠습니다.' : '남겼습니다.'}`, () => {
                        actions.setLog({ habitId: habit.id, date: targetDate, status: prevStatus, count: prevCount });
                      });
                    }}
                    style={({ pressed }) => [styles.dayCell, { opacity: outside ? 0.35 : pressed ? 0.6 : unscheduled ? 0.5 : 1 }]}>
                    <View style={[styles.dot, { backgroundColor: fill }, dotBorder]}>
                      {log?.status === 'frozen' ? <Icon name="pause" size={10} color={colors.accentText} /> : null}
                      {log?.status === 'skipped' ? <Icon name="minus" size={10} color={colors.textMuted} /> : null}
                    </View>
                    <Txt variant="caption" tone={isToday ? 'default' : 'faint'} style={isToday ? styles.todayLabel : undefined}>
                      {weekdayName(item)}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <CheckIn
            progress={todayCount} target={dayTarget(habit)} done={done} onPress={checkIn}
            onLongPress={() => {
              haptic.medium();
              setMenu(true);
            }}
            label={checkInLabel(habit, done, weeklyGoalMet)} />
        </View>
      </Pressable>
      <HabitAdjustSheet
        visible={menu}
        onClose={() => setMenu(false)}
        habit={habit}
        date={activeDate}
        todayLog={todayLog}
      />
    </>
  );
});

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingHorizontal: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // Inside the 습관 card: the card's own inset instead of the page's.
  onCard: { paddingHorizontal: space.lg },
  leftCol: { flex: 1, minWidth: 0, gap: space.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  titleText: { flex: 1 },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  statusBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill,
  },
  streakBadge: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  indented: { paddingLeft: space.sm },
  emoji: { fontSize: 17, lineHeight: 22 },
  todayLabel: { fontWeight: '700' },
  weekStrip: { flexDirection: 'row', gap: 4, maxWidth: 280 },
  dayCell: { flex: 1, alignItems: 'center', gap: 3 },
  dot: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  stepperBox: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
    borderRadius: radius.md, padding: space.sm,
  },
  stepperBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
  },
});
