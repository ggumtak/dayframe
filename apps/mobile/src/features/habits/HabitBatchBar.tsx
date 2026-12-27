import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { confirmCopy } from '@/components/confirmCopy';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Chip, Divider, Icon, type IconName, Row, Sheet, Txt } from '@/components/ui';
import { requireHabitHistory, useHabitActions } from '@/data/habits';
import { copyHabitsToClipboard } from '@/features/clipboard/itemClipboard';
import { replaceHabitDaysSource } from '@/features/dayType/cleanup';
import { DayKindManageSheet } from '@/features/dayType/DayKindSettings';
import { normalizeWeekdays } from '@/features/dayType/model';
import { useDayKinds } from '@/features/dayType/store';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { useReminderOverrides } from '@/features/reminders/overrides';
import type { PomodoroStep } from '@/features/routineRun/durations';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { priorityLabel, priorityShortcut } from '@/features/tasks/priority';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { withJosa } from '@/lib/josa';
import { sayDone } from '@/lib/say';
import type { Habit, HabitLogStatus, Priority } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { elevation, radius, space, useTheme } from '@/theme';

import { canFollow, WAKE } from './chain';
import { doneCount } from './checkIn';
import {
  getHabitMetaMap, HABIT_TIME_GROUPS, type HabitMeta, type HabitTimeOfDay, relinkUnarchivedHabit, setHabitMeta,
  useHabitMetaMap,
} from './habitMeta';
import { habitTimeGroup } from './layout';
import { habitPriority } from './priority';
import { weekdayOrder, weekdayShortName } from './schedule';

type SheetKind = null | 'group' | 'schedule' | 'more';

interface PlacementSnapshot {
  id: string;
  timeOfDay: HabitTimeOfDay | undefined;
  after: string | undefined;
}

const WEEKDAYS_PRESET = [1, 2, 3, 4, 5];
const WEEKEND_PRESET = [6, 7];

const ROUTINE_DURATION_PRESETS: {
  key: string;
  label: string;
  icon: IconName;
  minutes: number | undefined;
  pomodoro: PomodoroStep | undefined;
}[] = [
  { key: 'manual', label: '직접 완료', icon: 'check', minutes: undefined, pomodoro: undefined },
  { key: '25m', label: '25분', icon: 'clock', minutes: 25, pomodoro: undefined },
  { key: 'pomo25', label: '25/5 뽀모도로', icon: 'repeat', minutes: undefined, pomodoro: { focus: 25, rest: 5 } },
  { key: 'pomo50', label: '50/10 뽀모도로', icon: 'repeat', minutes: undefined, pomodoro: { focus: 50, rest: 10 } },
];

function BatchButton({ icon, label, accessibilityLabel, color, disabled, onPress }: {
  icon: IconName; label: string; accessibilityLabel?: string; color?: string; disabled?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.btn, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}>
      <Icon name={icon} size={18} color={color ?? colors.textMuted} />
      <Txt variant="caption" numberOfLines={1} style={{ color: color ?? colors.text }}>{label}</Txt>
    </Pressable>
  );
}

/** Restores `timeOfDay` and `after` in two passes so transient links can never form a cycle. */
function restorePlacement(snapshot: readonly PlacementSnapshot[]): void {
  for (const entry of snapshot) {
    setHabitMeta(entry.id, { after: undefined, timeOfDay: entry.timeOfDay });
  }
  for (const entry of snapshot) {
    if (entry.after) {
      setHabitMeta(entry.id, { after: entry.after, timeOfDay: entry.timeOfDay });
    }
  }
}

function weekdaysEqual(a: HabitMeta['weekdays'], b: HabitMeta['weekdays']): boolean {
  const na = normalizeWeekdays(a);
  const nb = normalizeWeekdays(b);
  if (!na && !nb) return true;
  if (!na || !nb || na.length !== nb.length) return false;
  return na.every((day, index) => day === nb[index]);
}

function ancestorHitsAny(
  habitId: string,
  metaMap: Readonly<Record<string, HabitMeta>>,
  targets: ReadonlySet<string>,
): boolean {
  const seen = new Set<string>([habitId]);
  let cursor = metaMap[habitId]?.after;
  while (cursor && cursor !== WAKE && !seen.has(cursor)) {
    if (targets.has(cursor)) return true;
    seen.add(cursor);
    cursor = metaMap[cursor]?.after;
  }
  return false;
}

/**
 * Multi-select batch action bar for the 습관 tab, matching `BatchBar` tokens, layout, and keyboard shortcuts.
 * Supports completing today, grouping by time-of-day or chaining into a sequential routine, editing day/weekday
 * schedules, skipping/resting/duration presets, archiving/unarchiving (all with 1-tap Undo), and permanent delete
 * behind a `ConfirmSheet`.
 */
export function HabitBatchBar({
  selected,
  allHabits,
  totalCount,
  allSelected,
  onSelectAll,
  onCancel,
  onCreateRotation,
  insideTabs = true,
}: {
  selected: Habit[];
  allHabits: Habit[];
  totalCount: number;
  allSelected?: boolean;
  onSelectAll: () => void;
  onCancel: () => void;
  onCreateRotation?: (habits: Habit[]) => void;
  /** True when rendered inside `(tabs)`, where the tab bar already absorbs `insets.bottom`. Defaults to `true`. */
  insideTabs?: boolean;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const prefs = usePersonalPrefs();
  const { setFabHidden } = useQuickAdd();
  const habitActions = useHabitActions();
  const habitMeta = useHabitMetaMap();
  const dayKinds = useDayKinds();
  const reminderOverrides = useReminderOverrides();

  const [sheet, setSheet] = useState<SheetKind>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [manageDayKinds, setManageDayKinds] = useState(false);

  // Batch schedule sheet draft state (tracks whether the user touched days and/or weekdays).
  const [draftDays, setDraftDays] = useState<HabitMeta['days']>(undefined);
  const [daysMixed, setDaysMixed] = useState(false);
  const [daysTouched, setDaysTouched] = useState(false);
  const [draftWeekdays, setDraftWeekdays] = useState<HabitMeta['weekdays']>(undefined);
  const [weekdaysMixed, setWeekdaysMixed] = useState(false);
  const [weekdaysTouched, setWeekdaysTouched] = useState(false);

  useEffect(() => {
    setFabHidden(true);
    return () => setFabHidden(false);
  }, [setFabHidden]);

  const count = selected.length;
  const single = count === 1 ? selected[0] : null;
  const everything = allSelected ?? (count > 0 && count === totalCount);
  const activeSelected = useMemo(() => selected.filter((habit) => !habit.archived_at), [selected]);
  const archivedSelected = useMemo(() => selected.filter((habit) => !!habit.archived_at), [selected]);
  const allArchived = count > 0 && activeSelected.length === 0;
  const linkedSelected = useMemo(() => selected.filter((habit) => !!habitMeta[habit.id]?.after), [selected, habitMeta]);
  const allKnownIds = useMemo(() => new Set(allHabits.map((habit) => habit.id)), [allHabits]);
  const subject = single ? `‘${single.name}’` : `습관 ${count}개`;

  const batchMarkToday = (status: 'completed' | 'skipped' | 'frozen') => {
    if (!activeSelected.length) return;
    // Preflight the entire selection so a failed history cannot leave a half-applied batch.
    const selectedDays = activeSelected.map(habit => {
      const date = logicalToday(habit.timezone, prefs.dayStartHour).toString();
      return { habit, date, logs: requireHabitHistory(habit.id, date) };
    });
    if (selectedDays.some(item => !item.logs)) return;
    if (status === 'completed') haptic.success();
    else haptic.tap();

    const snapshot = selectedDays.map(({ habit, date, logs }) => {
      const prevLog = logs?.find((log) => log.log_date === date);
      const prevStatus: HabitLogStatus | null = prevLog?.status ?? null;
      const prevCount = prevLog?.count ?? 0;
      const nextCount = status === 'completed' ? doneCount(habit, prevStatus === 'completed' ? prevCount : 0) : 0;
      habitActions.setLog({ habitId: habit.id, date, status, count: nextCount }, false);
      return { habitId: habit.id, date, prevStatus, prevCount };
    });

    setSheet(null);
    const activeSubject = activeSelected.length === 1 ? `‘${activeSelected[0].name}’` : `습관 ${activeSelected.length}개`;
    const message = status === 'completed'
      ? `${activeSubject} 오늘 완료했어요.`
      : status === 'skipped'
        ? `${activeSubject} 오늘 건너뛰었어요.`
        : `${activeSubject} 오늘 쉬어가기로 표시했어요.`;
    showToast(message, {
      cheer: status === 'completed',
      actionLabel: '실행 취소',
      onAction: () => {
        haptic.light();
        for (const entry of snapshot) {
          habitActions.setLog(
            { habitId: entry.habitId, date: entry.date, status: entry.prevStatus, count: entry.prevCount },
            false,
          );
        }
      },
    });
    onCancel();
  };

  const batchSetTimeGroup = (groupKey: HabitTimeOfDay, groupLabel: string) => {
    if (!count) return;
    haptic.success();
    const currentMeta = getHabitMetaMap();
    const snapshot: PlacementSnapshot[] = selected.map((habit) => ({
      id: habit.id,
      timeOfDay: currentMeta[habit.id]?.timeOfDay,
      after: currentMeta[habit.id]?.after,
    }));
    for (const habit of selected) {
      setHabitMeta(habit.id, { timeOfDay: groupKey, after: undefined });
    }
    setSheet(null);
    showToast(
      single
        ? `${subject} 시간대를 ${withJosa(groupLabel, '으로/로')} 바꿨어요.`
        : `습관 ${count}개의 시간대를 ${withJosa(groupLabel, '으로/로')} 바꿨어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          restorePlacement(snapshot);
        },
      },
    );
    onCancel();
  };

  const batchChainOrder = () => {
    if (activeSelected.length < 2) return;
    haptic.success();
    const currentMeta = getHabitMetaMap();
    const snapshot: PlacementSnapshot[] = activeSelected.map((habit) => ({
      id: habit.id,
      timeOfDay: currentMeta[habit.id]?.timeOfDay,
      after: currentMeta[habit.id]?.after,
    }));

    const activeIdSet = new Set(activeSelected.map((habit) => habit.id));
    const head = activeSelected[0];
    const headGroup = habitTimeGroup(head.id, (id) => currentMeta[id], allKnownIds);

    // If the head currently points into another selected habit, unlink it first so the chain starts cleanly.
    if (ancestorHitsAny(head.id, currentMeta, activeIdSet)) {
      setHabitMeta(head.id, { after: undefined, timeOfDay: headGroup });
    }

    for (let i = 1; i < activeSelected.length; i += 1) {
      const prev = activeSelected[i - 1];
      const curr = activeSelected[i];
      const liveMeta = getHabitMetaMap();
      if (canFollow(curr.id, prev.id, liveMeta)) {
        setHabitMeta(curr.id, { after: prev.id, timeOfDay: headGroup });
      }
    }

    setSheet(null);
    showToast(`습관 ${activeSelected.length}개를 순서대로 루틴으로 묶었어요.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        haptic.light();
        restorePlacement(snapshot);
      },
    });
    onCancel();
  };

  const batchUnlink = () => {
    if (!linkedSelected.length) return;
    haptic.tap();
    const currentMeta = getHabitMetaMap();
    const snapshot: PlacementSnapshot[] = linkedSelected.map((habit) => ({
      id: habit.id,
      timeOfDay: currentMeta[habit.id]?.timeOfDay,
      after: currentMeta[habit.id]?.after,
    }));
    for (const habit of linkedSelected) {
      const resolvedGroup = habitTimeGroup(habit.id, (id) => currentMeta[id], allKnownIds);
      setHabitMeta(habit.id, { after: undefined, timeOfDay: resolvedGroup });
    }
    setSheet(null);
    showToast(
      linkedSelected.length === 1
        ? `‘${linkedSelected[0].name}’ 루틴 연결을 해제했어요.`
        : `습관 ${linkedSelected.length}개의 루틴 연결을 해제했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          restorePlacement(snapshot);
        },
      },
    );
    onCancel();
  };

  const openScheduleSheet = () => {
    if (!count) return;
    const currentMeta = getHabitMetaMap();
    const firstDays = currentMeta[selected[0].id]?.days;
    const sameDays = selected.every((habit) => currentMeta[habit.id]?.days === firstDays);
    setDraftDays(sameDays ? firstDays : undefined);
    setDaysMixed(!sameDays);
    setDaysTouched(false);

    const firstWeekdays = normalizeWeekdays(currentMeta[selected[0].id]?.weekdays);
    const sameWeekdays = selected.every((habit) => weekdaysEqual(currentMeta[habit.id]?.weekdays, firstWeekdays));
    setDraftWeekdays(sameWeekdays ? firstWeekdays : undefined);
    setWeekdaysMixed(!sameWeekdays);
    setWeekdaysTouched(false);

    setSheet('schedule');
  };

  const applySchedule = () => {
    if (!count || (!daysTouched && !weekdaysTouched)) return;
    haptic.success();
    const currentMeta = getHabitMetaMap();
    const snapshot = selected.map((habit) => ({
      id: habit.id,
      days: currentMeta[habit.id]?.days,
      weekdays: currentMeta[habit.id]?.weekdays,
    }));
    const patch: Partial<HabitMeta> = {};
    if (daysTouched) patch.days = draftDays;
    if (weekdaysTouched) patch.weekdays = normalizeWeekdays(draftWeekdays);

    for (const habit of selected) {
      setHabitMeta(habit.id, patch);
    }

    const restoreDays = daysTouched;
    const restoreWeekdays = weekdaysTouched;
    setSheet(null);
    showToast(
      single ? `${subject} 할 날을 바꿨어요.` : `습관 ${count}개의 할 날을 바꿨어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          for (const entry of snapshot) {
            const revert: Partial<HabitMeta> = {};
            if (restoreDays) revert.days = entry.days;
            if (restoreWeekdays) revert.weekdays = entry.weekdays;
            setHabitMeta(entry.id, revert);
          }
        },
      },
    );
    onCancel();
  };

  const firstPriority = count ? habitPriority(habitMeta[selected[0].id]) : null;
  const batchPriority = (priority: Priority) => {
    const before = getHabitMetaMap();
    for (const { id } of selected) setHabitMeta(id, { priority });
    showToast(`습관 ${count}개의 우선순위를 바꿨어요. (${priorityLabel(priority)})`, {
      actionLabel: '실행 취소',
      onAction: () => {
        for (const { id } of selected) setHabitMeta(id, { priority: before[id]?.priority });
      },
    });
    onCancel();
  };

  const batchDurationPreset = (preset: (typeof ROUTINE_DURATION_PRESETS)[number]) => {
    if (!count) return;
    haptic.success();
    const currentMeta = getHabitMetaMap();
    const snapshot = selected.map((habit) => ({
      id: habit.id,
      minutes: currentMeta[habit.id]?.minutes,
      pomodoro: currentMeta[habit.id]?.pomodoro,
    }));
    for (const habit of selected) {
      setHabitMeta(habit.id, { minutes: preset.minutes, pomodoro: preset.pomodoro });
    }
    setSheet(null);
    showToast(
      `${subject} 루틴 시간을 ${withJosa(preset.label, '으로/로')} 설정했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          for (const entry of snapshot) {
            setHabitMeta(entry.id, { minutes: entry.minutes, pomodoro: entry.pomodoro });
          }
        },
      },
    );
    onCancel();
  };

  const batchArchive = () => {
    if (!activeSelected.length) return;
    haptic.tap();
    const beforeMeta = getHabitMetaMap();
    const placementBefore: PlacementSnapshot[] = allHabits.map((habit) => ({
      id: habit.id,
      timeOfDay: beforeMeta[habit.id]?.timeOfDay,
      after: beforeMeta[habit.id]?.after,
    }));
    const targets = [...activeSelected];
    for (const habit of targets) {
      habitActions.archive(habit.id);
    }
    const afterMeta = getHabitMetaMap();
    const changedPlacement = placementBefore.filter((entry) =>
      afterMeta[entry.id]?.after !== entry.after || afterMeta[entry.id]?.timeOfDay !== entry.timeOfDay,
    );

    setSheet(null);
    showToast(
      targets.length === 1 ? `‘${targets[0].name}’ 보관했어요.` : `습관 ${targets.length}개를 보관했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          for (const habit of targets) habitActions.unarchive(habit.id);
          restorePlacement(changedPlacement);
        },
      },
    );
    onCancel();
  };

  const batchUnarchive = () => {
    if (!archivedSelected.length) return;
    haptic.success();
    const beforeMeta = getHabitMetaMap();
    const targets = [...archivedSelected];
    const snapshot: PlacementSnapshot[] = targets.map((habit) => ({
      id: habit.id,
      timeOfDay: beforeMeta[habit.id]?.timeOfDay,
      after: beforeMeta[habit.id]?.after,
    }));
    const liveIds = new Set(allHabits.filter((habit) => !habit.archived_at).map((habit) => habit.id));
    for (const habit of targets) {
      relinkUnarchivedHabit(habit.id, liveIds);
      habitActions.unarchive(habit.id);
      liveIds.add(habit.id);
    }

    setSheet(null);
    showToast(
      targets.length === 1 ? `‘${targets[0].name}’ 보관을 해제했어요.` : `습관 ${targets.length}개의 보관을 해제했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          for (const habit of targets) habitActions.archive(habit.id);
          restorePlacement(snapshot);
        },
      },
    );
    onCancel();
  };

  const confirmBatchDelete = () => {
    if (!count) return;
    haptic.warning();
    const targets = [...selected];
    for (const habit of targets) {
      habitActions.remove(habit.id);
    }
    sayDone(targets.length === 1 ? `‘${targets[0].name}’ 삭제했어요.` : `습관 ${targets.length}개를 삭제했어요.`);
    onCancel();
  };

  const batchCreateRotation = () => {
    if (activeSelected.length < 2 || !onCreateRotation) return;
    haptic.tap();
    const targets = [...activeSelected];
    setSheet(null);
    onCancel();
    onCreateRotation(targets);
  };

  const batchCopyHabits = () => {
    if (!count) return;
    const targets = [...selected];
    setSheet(null);
    copyHabitsToClipboard(targets, getHabitMetaMap(), (id) => reminderOverrides.habits[id] ?? null);
    onCancel();
  };

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        onCancel();
        return true;
      }
      if (event.editing) return false;
      const nextPriority = prefs.singleKeyShortcuts && count && priorityShortcut(event);
      if (nextPriority) {
        if (!event.repeat) batchPriority(nextPriority);
        return true;
      }
      if (matchesCombo(event, 'mod+a')) {
        onSelectAll();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen + 10, enabled: sheet === null && !confirmDelete },
  );

  const order = weekdayOrder(prefs.startOfWeek);
  const chosenWeekdays = normalizeWeekdays(draftWeekdays);
  const chosenKey = chosenWeekdays ? chosenWeekdays.join(',') : '';
  const isWorkdays = chosenKey === '1,2,3,4,5';
  const isWeekend = chosenKey === '6,7';
  const showWeekdaysUnset = weekdaysMixed && !weekdaysTouched;
  const weekdaySummary = showWeekdaysUnset
    ? '서로 다름'
    : !chosenWeekdays
      ? '매일'
      : isWorkdays
        ? '평일 (월~금)'
        : isWeekend
          ? '주말 (토·일)'
          : '매주 ' + order.filter((day) => chosenWeekdays.includes(day)).map(weekdayShortName).join('·');

  const toggleWeekday = (day: number) => {
    haptic.tap();
    const base = showWeekdaysUnset ? [] : (chosenWeekdays ?? []);
    const next = base.includes(day) ? base.filter((item) => item !== day) : [...base, day];
    setDraftWeekdays(normalizeWeekdays(next));
    setWeekdaysMixed(false);
    setWeekdaysTouched(true);
  };

  const chainPreview = activeSelected.length <= 3
    ? activeSelected.map((habit) => habit.name).join(' → ')
    : `${activeSelected[0].name} → … → ${activeSelected[activeSelected.length - 1].name}`;

  return (
    <>
      <View
        style={[
          styles.wrap,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            paddingBottom: insideTabs ? space.sm : Math.max(insets.bottom, space.sm),
          },
          elevation(colors, 2),
        ]}>
        <View style={styles.topRow}>
          <Txt variant="smallStrong" tabular>{count}개 선택됨</Txt>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onSelectAll}>
            <Txt variant="smallStrong" tone="muted">{everything ? '모두 해제' : '모두 선택'}</Txt>
          </Pressable>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onCancel} style={{ marginLeft: space.md }}>
            <Txt variant="smallStrong">닫기</Txt>
          </Pressable>
        </View>
        {count ? (
          <View style={{ paddingHorizontal: space.sm, paddingBottom: space.sm }}>
            <PriorityPicker value={selected.every(habit => habitPriority(habitMeta[habit.id]) === firstPriority) ? firstPriority : null}
              onChange={batchPriority} />
          </View>
        ) : null}
        <View
          style={[styles.actions, { borderTopColor: colors.border, opacity: count ? 1 : 0.45 }]}
          pointerEvents={count ? 'auto' : 'none'}>
          <BatchButton
            icon="check-circle"
            label="완료"
            accessibilityLabel="오늘 완료"
            disabled={activeSelected.length === 0}
            onPress={() => batchMarkToday('completed')}
          />
          <BatchButton
            icon="clock"
            label="시간대"
            accessibilityLabel="시간대 및 루틴 묶기"
            onPress={() => setSheet('group')}
          />
          <BatchButton
            icon="calendar"
            label="할 날"
            accessibilityLabel="할 날 설정"
            onPress={openScheduleSheet}
          />
          <BatchButton
            icon="more-horizontal"
            label="더 보기"
            accessibilityLabel="메뉴 더 보기"
            onPress={() => setSheet('more')}
          />
          <BatchButton
            icon={allArchived ? 'rotate-ccw' : 'archive'}
            label={allArchived ? '보관 해제' : '보관'}
            onPress={allArchived ? batchUnarchive : batchArchive}
          />
          <BatchButton
            icon="trash-2"
            label="삭제"
            color={colors.danger}
            onPress={() => {
              haptic.warning();
              setConfirmDelete(true);
            }}
          />
        </View>
      </View>

      <Sheet visible={sheet === 'group'} onClose={() => setSheet(null)} title={single ? '시간대 바꾸기' : `습관 ${count}개 시간대·루틴 묶기`}>
        {HABIT_TIME_GROUPS.map((group) => (
          <Row
            key={group.key}
            icon={group.icon}
            label={group.label}
            onPress={() => batchSetTimeGroup(group.key, group.label)}
          />
        ))}
        {activeSelected.length >= 2 || linkedSelected.length > 0 ? (
          <>
            <Divider style={{ marginVertical: space.xs }} />
            <Txt variant="eyebrow" tone="muted" style={styles.sheetSubhead}>루틴 연결</Txt>
            {activeSelected.length >= 2 ? (
              <Row
                icon="link"
                label="순서대로 루틴 묶기"
                detail={chainPreview}
                onPress={batchChainOrder}
              />
            ) : null}
            {activeSelected.length >= 2 && onCreateRotation ? (
              <Row
                icon="repeat"
                label="번갈아 집중으로 묶기"
                detail="선택한 습관을 순서대로 번갈아 실행"
                detailBelow
                onPress={batchCreateRotation}
              />
            ) : null}
            {linkedSelected.length > 0 ? (
              <Row
                icon="x"
                label="연결 해제"
                detail={`${linkedSelected.length}개`}
                onPress={batchUnlink}
              />
            ) : null}
          </>
        ) : null}
      </Sheet>

      <Sheet visible={sheet === 'schedule'} onClose={() => setSheet(null)} title={single ? '할 날' : `습관 ${count}개의 할 날`}>
        <View style={{ gap: space.lg }}>
          <View style={{ gap: space.sm }}>
            <View style={styles.sectionHead}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">할 날</Txt>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                {daysMixed && !daysTouched ? (
                  <Txt variant="small" tone="faint">서로 다름</Txt>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="하루 유형 관리"
                  hitSlop={8}
                  onPress={() => {
                    haptic.tap();
                    setManageDayKinds(true);
                  }}
                  style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 3, opacity: pressed ? 0.6 : 1 }]}>
                  <Icon name="plus" size={13} color={colors.accentText} />
                  <Txt variant="smallStrong" tone="accent">하루 유형 관리</Txt>
                </Pressable>
              </View>
            </View>
            <View style={styles.chipRow}>
              <Chip
                label="모든 날"
                selected={!(daysMixed && !daysTouched) && draftDays === undefined}
                onPress={() => {
                  setDraftDays(undefined);
                  setDaysMixed(false);
                  setDaysTouched(true);
                }}
              />
              {dayKinds.map((choice) => (
                <Chip
                  key={choice.id}
                  label={choice.label}
                  icon={choice.icon}
                  selected={!(daysMixed && !daysTouched) && draftDays === choice.id}
                  onPress={() => {
                    setDraftDays(choice.id);
                    setDaysMixed(false);
                    setDaysTouched(true);
                  }}
                />
              ))}
            </View>
          </View>

          <View style={{ gap: space.sm }}>
            <View style={styles.sectionHead}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">요일</Txt>
              <Txt variant="small" tone={showWeekdaysUnset ? 'faint' : 'muted'} style={{ flex: 1, textAlign: 'right' }}>
                {weekdaySummary}
              </Txt>
            </View>
            <View style={styles.chipRow}>
              <Chip
                label="매일"
                selected={!showWeekdaysUnset && !chosenWeekdays}
                onPress={() => {
                  setDraftWeekdays(undefined);
                  setWeekdaysMixed(false);
                  setWeekdaysTouched(true);
                }}
              />
              <Chip
                label="평일"
                selected={!showWeekdaysUnset && isWorkdays}
                onPress={() => {
                  setDraftWeekdays(WEEKDAYS_PRESET);
                  setWeekdaysMixed(false);
                  setWeekdaysTouched(true);
                }}
              />
              <Chip
                label="주말"
                selected={!showWeekdaysUnset && isWeekend}
                onPress={() => {
                  setDraftWeekdays(WEEKEND_PRESET);
                  setWeekdaysMixed(false);
                  setWeekdaysTouched(true);
                }}
              />
            </View>
            <View style={styles.weekdays}>
              {order.map((day) => {
                const explicitOn = !showWeekdaysUnset && !!chosenWeekdays?.includes(day);
                const everyDayOn = !showWeekdaysUnset && !chosenWeekdays;
                const active = explicitOn || everyDayOn;
                return (
                  <Pressable
                    key={day}
                    accessibilityRole="checkbox"
                    accessibilityLabel={weekdayShortName(day) + '요일'}
                    accessibilityState={{ checked: active }}
                    hitSlop={4}
                    onPress={() => toggleWeekday(day)}
                    style={({ pressed }) => [
                      styles.weekday,
                      {
                        borderColor: explicitOn ? colors.accent : colors.border,
                        backgroundColor: active
                          ? colors.accentSoft
                          : pressed
                            ? colors.surfaceMuted
                            : colors.surface,
                        opacity: everyDayOn && !pressed ? 0.82 : 1,
                      },
                    ]}>
                    <Txt variant="smallStrong" style={{ color: active ? colors.accentText : colors.textMuted }}>
                      {weekdayShortName(day)}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.sheetActions}>
            <Button label="취소" kind="secondary" onPress={() => setSheet(null)} style={{ flex: 1 }} />
            <Button
              label="적용"
              kind="primary"
              disabled={!daysTouched && !weekdaysTouched}
              onPress={applySchedule}
              style={{ flex: 2 }}
            />
          </View>
        </View>
      </Sheet>

      <Sheet visible={sheet === 'more'} onClose={() => setSheet(null)} title={single ? single.name : `습관 ${count}개`}>
        <ScrollView style={{ maxHeight: 420 }}>
          {activeSelected.length >= 2 && onCreateRotation ? (
            <Row
              icon="repeat"
              label="번갈아 집중으로 묶기"
              detail="선택한 습관을 순서대로 번갈아 실행"
              detailBelow
              onPress={batchCreateRotation}
            />
          ) : null}
          <Row
            icon="copy"
            label={selected.length === 1 ? '습관 복사' : `습관 ${selected.length}개 복사`}
            detail="다른 시간대·날에 붙여넣기" detailBelow={width / fontScale < 340}
            onPress={batchCopyHabits}
          />
          <Divider style={{ marginVertical: space.xs }} />
          {activeSelected.length > 0 ? (
            <>
              <Row
                icon="skip-forward"
                label="오늘 건너뛰기"
                onPress={() => batchMarkToday('skipped')}
              />
              <Row
                icon="pause-circle"
                label="오늘 쉬어가기"
                onPress={() => batchMarkToday('frozen')}
              />
              <Divider style={{ marginVertical: space.xs }} />
            </>
          ) : null}

          <Txt variant="eyebrow" tone="muted" style={styles.sheetSubhead}>루틴 시간 한 번에 설정</Txt>
          <View style={[styles.chipRow, { paddingVertical: space.sm }]}>
            {ROUTINE_DURATION_PRESETS.map((preset) => (
              <Chip
                key={preset.key}
                icon={preset.icon}
                label={preset.label}
                onPress={() => batchDurationPreset(preset)}
              />
            ))}
          </View>

          <Divider style={{ marginVertical: space.xs }} />
          {activeSelected.length > 0 ? (
            <Row
              icon="archive"
              label="보관"
              detail={archivedSelected.length > 0 ? `${activeSelected.length}개` : undefined}
              onPress={batchArchive}
            />
          ) : null}
          {archivedSelected.length > 0 ? (
            <Row
              icon="rotate-ccw"
              label="보관 해제"
              detail={activeSelected.length > 0 ? `${archivedSelected.length}개` : undefined}
              onPress={batchUnarchive}
            />
          ) : null}
        </ScrollView>
      </Sheet>

      <ConfirmSheet
        visible={confirmDelete}
        title={`선택한 습관 ${count}개를 삭제할까요?`}
        message={confirmCopy.habitWarning}
        items={confirmDelete ? selected.map(habit => habit.name) : undefined}
        onConfirm={confirmBatchDelete}
        onClose={() => setConfirmDelete(false)}
      />

      <DayKindManageSheet
        visible={manageDayKinds}
        onClose={() => setManageDayKinds(false)}
        onCreated={(created) => {
          setDraftDays(created.id);
          setDaysMixed(false);
          setDaysTouched(true);
        }}
        onRemoved={(source, target) => {
          // Swap a merged source for its target; untouched choices and the mixed/touched state stay as they were.
          const next = replaceHabitDaysSource(draftDays, source, target);
          if (next !== draftDays) setDraftDays(next);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    bottom: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: 10,
  },
  actions: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
  },
  btn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
  },
  sheetSubhead: {
    paddingTop: space.sm,
    paddingBottom: space.xs,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    alignItems: 'center',
  },
  weekdays: {
    flexDirection: 'row',
    gap: 6,
  },
  weekday: {
    flex: 1,
    height: 36,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetActions: {
    flexDirection: 'row',
    gap: space.sm,
    marginTop: space.xs,
  },
});
