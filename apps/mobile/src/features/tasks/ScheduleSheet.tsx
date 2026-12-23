import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { MonthCalendar } from '@/components/MonthCalendar';
import { Button, Chip, Icon, IconButton, Row, Segmented, Sheet, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { useTaskActions, useTaskIndex } from '@/data/tasks';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { parseErrorMessage } from '@/features/quick-add/messages';
import { reminderSummary } from '@/features/reminders/lead';
import { useReminderOverrides } from '@/features/reminders/overrides';
import { REMINDERS_SUPPORTED, TaskReminderPicker } from '@/features/reminders/ReminderChips';
import { useReminderSettings } from '@/features/reminders/settings';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import {
  describeRecurrence, dueDate, dueMinutes, formatDue, formatDurationMinutes, formatTime, instantFor, logicalToday, type PlainDate, Temporal,
  weekdayName,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { analyzeTask, type RecurrenceMode, type Task, type TaskPatch } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { RepeatPicker, repeatPatch } from './RepeatSheet';
import { parseTypedTime, timeInputText } from './timeInput';
import { localTimeString, type RescheduleOptions, schedulePatch } from './useTaskFlow';

const PLACEHOLDER = '⁣';

const timePresets: { minutes: number | null; label: string }[] = [
  { minutes: null, label: '종일' },
  { minutes: 9 * 60, label: '오전 9시' },
  { minutes: 12 * 60, label: '낮 12시' },
  { minutes: 15 * 60, label: '오후 3시' },
  { minutes: 18 * 60, label: '오후 6시' },
  { minutes: 21 * 60, label: '오후 9시' },
];

const durationPresets: { minutes: number | null; label: string }[] = [
  { minutes: null, label: '없음' },
  { minutes: 15, label: '15분' },
  { minutes: 30, label: '30분' },
  { minutes: 60, label: '1시간' },
  { minutes: 120, label: '2시간' },
];

/** The month grid re-renders only when the date it shows changes, not on every time or pane change. */
const Calendar = memo(MonthCalendar);

type Pane = 'main' | 'time' | 'duration' | 'reminder' | 'repeat';
const paneTitles: Record<Pane, string> = {
  main: '일정 변경',
  time: '시간',
  duration: '소요 시간',
  reminder: '알림',
  repeat: '반복',
};

export type SchedulePickHandler = (
  task: Task,
  date: PlainDate | null,
  minutes?: number | null,
  options?: RescheduleOptions,
) => void;

/**
 * Date, time, duration, alert and repeat in one clean sheet. Keeps `<Sheet>` mounted while closing so the
 * slide-down animation completes smoothly, and resets cleanly whenever opened for a task.
 */
export function ScheduleSheet({ task, onClose, onPick }: {
  task: Task | null; onClose: () => void; onPick: SchedulePickHandler;
}) {
  const [lastTask, setLastTask] = useState<Task | null>(task);
  const [openId, setOpenId] = useState(0);
  const [wasOpen, setWasOpen] = useState(!!task);
  if (task && !wasOpen) {
    setWasOpen(true);
    setOpenId((n) => n + 1);
    setLastTask(task);
  } else if (!task && wasOpen) {
    setWasOpen(false);
  } else if (task && lastTask?.id !== task.id) {
    setOpenId((n) => n + 1);
    setLastTask(task);
  }
  if (!lastTask) return null;
  return <ScheduleContent key={`${lastTask.id}-${openId}`} visible={!!task} task={lastTask} onClose={onClose} onPick={onPick} />;
}

function QuickDateTile({
  icon,
  label,
  sub,
  selected,
  onPress,
}: {
  icon: 'sun' | 'sunrise' | 'arrow-right' | 'coffee';
  label: string;
  sub?: string;
  selected?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sub ? `${label} ${sub}` : label}
      accessibilityState={{ selected: !!selected }}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.quickTile,
        {
          backgroundColor: selected ? colors.accentSoft : colors.surfaceMuted,
          borderColor: selected ? colors.accent : 'transparent',
          opacity: pressed ? 0.72 : 1,
        },
      ]}>
      <Icon name={icon} size={17} color={selected ? colors.accentText : colors.textMuted} />
      <Txt variant="caption" style={{ color: selected ? colors.accentText : colors.text, fontWeight: '700' }} numberOfLines={1}>
        {label}
      </Txt>
      {sub ? (
        <Txt variant="meta" tone={selected ? 'accent' : 'faint'} numberOfLines={1}>
          {sub}
        </Txt>
      ) : null}
    </Pressable>
  );
}

function ScheduleContent({ visible, task: opened, onClose, onPick }: {
  visible: boolean; task: Task; onClose: () => void; onPick: SchedulePickHandler;
}) {
  const { colors } = useTheme();
  const { timeFormat, dayStartHour } = usePersonalPrefs();
  const actions = useTaskActions();
  const { height } = useWindowDimensions();
  const reminderSettings = useReminderSettings();
  const reminderOverrides = useReminderOverrides();
  // A caller may hold the task as it was when the sheet opened; the live copy shows edits made here.
  const { byId } = useTaskIndex();
  const task = byId.get(opened.id) ?? opened;
  const now = useMemo(() => logicalToday(task.timezone, dayStartHour), [task.timezone, dayStartHour]);
  const current = useMemo(() => dueDate({ due_at: task.due_at, timezone: task.timezone }), [task.due_at, task.timezone]);
  const initialMinutes = dueMinutes(task);
  const initialDuration = task.duration_minutes ?? null;
  const [minutes, setMinutes] = useState<number | null>(initialMinutes);
  const [duration, setDuration] = useState<number | null>(initialDuration);
  // Sync staged values when the underlying task changes externally without clobbering unsaved edits.
  const [trackedInitial, setTrackedInitial] = useState({ minutes: initialMinutes, duration: initialDuration });
  if (trackedInitial.minutes !== initialMinutes || trackedInitial.duration !== initialDuration) {
    const prev = trackedInitial;
    setTrackedInitial({ minutes: initialMinutes, duration: initialDuration });
    if (minutes === prev.minutes) setMinutes(initialMinutes);
    if (duration === prev.duration) setDuration(initialDuration);
  }
  const [pane, setPane] = useState<Pane>('main');
  const [typing, setTyping] = useState(false);
  const [when, setWhen] = useState('');
  // For repeating tasks: edit only this occurrence ("이번만") or shift the whole series ("이후 반복도").
  const [repeatScope, setRepeatScope] = useState<'occurrence' | 'series'>('occurrence');
  // The exact-time field's text while it is open inside the time pane.
  const [timeText, setTimeText] = useState<string | null>(null);
  const [timeError, setTimeError] = useState(false);
  const stageMinutes = useCallback((next: number | null) => {
    setMinutes(next);
    // An all-day repeating series cannot be timed for a single occurrence only; switch scope to the series so saving succeeds cleanly.
    if (next !== null && task.recurrence_rule && task.all_day) {
      setRepeatScope('series');
    }
  }, [task.recurrence_rule, task.all_day]);
  const timeChanged = minutes !== initialMinutes;
  const durationChanged = duration !== initialDuration;

  const parsedText = useMemo(() => {
    if (!when.trim()) return null;
    try {
      const calendarToday = Temporal.Now.plainDateISO(task.timezone);
      const isRelative = /(?:시간|분)\s*(?:후|뒤)|\bin\s+\d/i.test(when);
      const parseNow = !isRelative && !now.equals(calendarToday)
        ? now.toZonedDateTime({ timeZone: task.timezone, plainTime: { hour: 23, minute: 59 } }).toInstant().toString()
        : undefined;
      const { task: parsed, tokens } = analyzeTask({
        text: when + ' ' + PLACEHOLDER,
        timezone: task.timezone,
        ...(parseNow ? { now: parseNow } : {}),
      });
      const leftover = parsed.title.replace(PLACEHOLDER, '').trim();
      if (leftover) return { error: `‘${leftover}’ 부분은 인식하지 못했습니다.` };
      if (!parsed.due_at && !parsed.duration_minutes) return { error: '날짜나 시간, 소요 시간을 함께 입력해 주세요.' };

      const hasDateToken = tokens.some((token) => token.kind === 'date');
      const hasTimeToken = tokens.some((token) => token.kind === 'time');
      const hasRecurrenceToken = tokens.some((token) => token.kind === 'recurrence');

      // If the user typed only a clock time (e.g. "오후 4시") on an existing dated task, keep its current date.
      // Relative times ("30분 후", "2시간 뒤") stay anchored to now instead of reverting to an overdue date.
      let dueAt = parsed.due_at;
      let allDay = parsed.all_day;
      let localTime = parsed.recurrence_local_time ?? null;
      if (parsed.due_at && !hasDateToken && !hasRecurrenceToken && hasTimeToken && current && !isRelative) {
        const parsedTime = Temporal.Instant.from(parsed.due_at).toZonedDateTimeISO(task.timezone);
        const mins = parsedTime.hour * 60 + parsedTime.minute;
        dueAt = instantFor(current, mins, task.timezone);
        allDay = false;
        localTime = localTimeString(mins);
      }

      // Preserve existing recurrence when the user didn't explicitly type a new recurrence rule.
      const keepRecurrence = !hasRecurrenceToken && !!task.recurrence_rule;
      const nextRule = hasRecurrenceToken ? parsed.recurrence_rule : (keepRecurrence ? task.recurrence_rule : null);
      const nextMode = hasRecurrenceToken ? parsed.recurrence_mode : (keepRecurrence ? task.recurrence_mode : 'schedule');

      const preserveOneOccurrence = repeatScope === 'occurrence'
        && !hasRecurrenceToken
        && !!task.recurrence_rule
        && !!task.due_at
        && !!dueAt
        && task.all_day === allDay;

      const patch: TaskPatch = preserveOneOccurrence && dueAt && task.due_at
        ? {
          due_at: dueAt,
          expected_due_at: task.due_at,
          preserve_recurrence: true,
        }
        : {
          ...(dueAt ? {
            due_at: dueAt,
            all_day: allDay,
            recurrence_rule: nextRule,
            recurrence_mode: nextMode,
            recurrence_local_time: nextRule ? (allDay ? null : localTime ?? task.recurrence_local_time) : null,
          } : {}),
          ...(parsed.duration_minutes ? { duration_minutes: parsed.duration_minutes } : {}),
        };
      const extraDuration = preserveOneOccurrence ? parsed.duration_minutes : null;
      const label = [
        dueAt ? formatDue({ due_at: dueAt, all_day: allDay, timezone: task.timezone }, timeFormat, dayStartHour) : null,
        parsed.duration_minutes ? formatDurationMinutes(parsed.duration_minutes) : null,
        describeRecurrence(nextRule, nextMode),
      ].filter(Boolean).join(' · ');
      return { patch, extraDuration, preserveOneOccurrence, movedDueAt: dueAt, label };
    } catch (error) {
      return { error: parseErrorMessage(error) ?? '날짜나 시간을 입력해 주세요.' };
    }
  }, [
    when, task.timezone, task.recurrence_rule, task.recurrence_mode, task.recurrence_local_time, task.due_at, task.all_day,
    current, now, timeFormat, dayStartHour, repeatScope,
  ]);

  // Day taps read the latest selection through a ref, so the calendar's callback never changes and it is not re-rendered.
  const latest = useRef({ task, minutes, duration, durationChanged, repeatScope, timeFormat, dayStartHour, actions, onPick, onClose });
  useEffect(() => {
    latest.current = { task, minutes, duration, durationChanged, repeatScope, timeFormat, dayStartHour, actions, onPick, onClose };
  });
  const choose = useCallback((date: PlainDate | null, overrideMinutes?: number | null, overrideScope?: 'occurrence' | 'series') => {
    const {
      task: target,
      minutes: stagedTime,
      duration: stagedDuration,
      durationChanged: hasDurationChange,
      repeatScope: scope,
      timeFormat: tf,
      dayStartHour: shift,
      actions: taskActions,
      onPick: pick,
      onClose: close,
    } = latest.current;
    const effectiveMinutes = overrideMinutes !== undefined ? overrideMinutes : stagedTime;
    const effectiveScope = overrideScope ?? scope;
    const occurrenceOnly = effectiveScope === 'occurrence';
    const currentMinutes = dueMinutes(target);
    const hasTimeChange = date !== null && effectiveMinutes !== currentMinutes;

    // When the user explicitly chose "이후 반복도" for a repeating task and changed only its date, re-anchor the whole
    // series directly (useTaskFlow.reschedule defaults date-only moves of repeating tasks to occurrence-only).
    if (date && target.recurrence_rule && target.due_at && !occurrenceOnly && !hasTimeChange) {
      const prevSnapshot = {
        due_at: target.due_at,
        all_day: target.all_day,
        recurrence_rule: target.recurrence_rule,
        recurrence_mode: target.recurrence_mode,
        recurrence_local_time: target.recurrence_local_time,
        occurrence_at: target.occurrence_at,
        duration_minutes: target.duration_minutes,
      };
      const nextPatch = schedulePatch(target, date, effectiveMinutes);
      if (!('preserve_recurrence' in nextPatch) && hasDurationChange) {
        nextPatch.duration_minutes = stagedDuration;
      }
      taskActions.update(target.id, nextPatch);
      const movedDueAt = 'due_at' in nextPatch ? (nextPatch.due_at ?? null) : null;
      const movedAllDay = 'all_day' in nextPatch ? !!nextPatch.all_day : false;
      const formatted = movedDueAt
        ? formatDue({ due_at: movedDueAt, timezone: target.timezone, all_day: movedAllDay }, tf, shift)
        : null;
      showToast(formatted ? `반복 일정을 ‘${formatted}’ 기준으로 바꿨습니다.` : '반복 일정을 바꿨습니다.', {
        actionLabel: '실행 취소',
        onAction: () => {
          taskActions.update(target.id, {
            due_at: prevSnapshot.due_at,
            all_day: prevSnapshot.all_day,
            recurrence_rule: prevSnapshot.recurrence_rule,
            recurrence_mode: prevSnapshot.recurrence_mode,
            recurrence_local_time: prevSnapshot.recurrence_local_time,
            ...(hasDurationChange ? { duration_minutes: prevSnapshot.duration_minutes } : {}),
          });
          if (prevSnapshot.occurrence_at) {
            queryClient.setQueryData<Task[]>(keys.tasks, (list) => list?.map((item) => (
              item.id === target.id ? { ...item, occurrence_at: prevSnapshot.occurrence_at } : item
            )));
          }
        },
      });
      close();
      return;
    }

    const options: RescheduleOptions | undefined = hasDurationChange || target.recurrence_rule
      ? {
        ...(hasDurationChange ? { durationMinutes: stagedDuration } : {}),
        ...(target.recurrence_rule ? { occurrenceOnly } : {}),
      }
      : undefined;
    pick(target, date, date ? effectiveMinutes : undefined, options);
    close();
  }, []);

  const applyDurationOnly = (targetDuration: number | null = duration) => {
    const prevDuration = task.duration_minutes;
    actions.update(task.id, { duration_minutes: targetDuration });
    haptic.success();
    const label = targetDuration ? formatDurationMinutes(targetDuration) : null;
    showToast(label ? `소요 시간을 ${label}${josa(label, '으로/로')} 설정했습니다.` : '소요 시간을 지웠습니다.', {
      actionLabel: '실행 취소',
      onAction: () => actions.update(task.id, { duration_minutes: prevDuration }),
    });
    onClose();
  };

  const applyStaged = () => {
    if (timeChanged) {
      choose(current ?? now);
    } else if (durationChanged) {
      applyDurationOnly();
    }
  };

  const stagePlusOneHour = () => {
    haptic.tap();
    setTimeText(null);
    setTimeError(false);
    if (minutes !== null) {
      stageMinutes((minutes + 60) % 1440);
      return;
    }
    const nextHour = Temporal.Now.zonedDateTimeISO(task.timezone).add({ hours: 1 });
    stageMinutes(nextHour.hour * 60 + nextHour.minute);
  };

  const applyTyped = () => {
    if (!parsedText?.patch) return;
    const prevSnapshot = {
      due_at: task.due_at,
      all_day: task.all_day,
      recurrence_rule: task.recurrence_rule,
      recurrence_mode: task.recurrence_mode,
      recurrence_local_time: task.recurrence_local_time,
      occurrence_at: task.occurrence_at,
      duration_minutes: task.duration_minutes,
    };
    actions.update(task.id, parsedText.patch);
    if (parsedText.extraDuration) {
      actions.update(task.id, { duration_minutes: parsedText.extraDuration });
    }
    haptic.success();
    showToast(`일정을 ‘${parsedText.label}’${josa(parsedText.label, '으로/로')} 바꿨습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        if (parsedText.preserveOneOccurrence && prevSnapshot.due_at) {
          const live = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === task.id);
          actions.update(task.id, {
            due_at: prevSnapshot.due_at,
            expected_due_at: live?.due_at ?? parsedText.movedDueAt ?? prevSnapshot.due_at,
            preserve_recurrence: true,
          });
          if (prevSnapshot.occurrence_at) {
            queryClient.setQueryData<Task[]>(keys.tasks, (list) => list?.map((item) => (
              item.id === task.id ? { ...item, occurrence_at: prevSnapshot.occurrence_at } : item
            )));
          }
          if (parsedText.extraDuration) {
            actions.update(task.id, { duration_minutes: prevSnapshot.duration_minutes });
          }
        } else {
          actions.update(task.id, {
            due_at: prevSnapshot.due_at,
            all_day: prevSnapshot.all_day,
            recurrence_rule: prevSnapshot.recurrence_rule,
            recurrence_mode: prevSnapshot.recurrence_mode,
            recurrence_local_time: prevSnapshot.recurrence_local_time,
            duration_minutes: prevSnapshot.duration_minutes,
          });
        }
      },
    });
    onClose();
  };

  const typedMinutes = timeText === null ? null : parseTypedTime(timeText, minutes, timeFormat);

  const back = useCallback(() => {
    if (timeText !== null && typedMinutes !== null) {
      stageMinutes(typedMinutes);
    }
    setTimeText(null);
    setTimeError(false);
    setPane('main');
  }, [timeText, typedMinutes, stageMinutes]);

  const applyRepeat = (rule: string | null, mode: RecurrenceMode) => {
    const basePatch = repeatPatch(task, rule, mode, dayStartHour);
    const extra: Exclude<TaskPatch, { preserve_recurrence: true }> = {};
    if (rule) {
      if (timeChanged || (!task.due_at && minutes !== null)) {
        extra.due_at = instantFor(current ?? now, minutes, task.timezone);
        extra.all_day = minutes === null;
        extra.recurrence_local_time = minutes === null ? null : localTimeString(minutes);
      }
      if (durationChanged) {
        extra.duration_minutes = duration;
      }
    }
    const base = basePatch && !('preserve_recurrence' in basePatch) ? basePatch : {};
    const patch: TaskPatch = { ...base, ...extra };
    if (Object.keys(patch).length > 0) {
      actions.update(task.id, patch);
      haptic.tap();
    }
    back();
  };

  const clearTimeRow = () => {
    haptic.tap();
    setTimeText(null);
    setTimeError(false);
    if (current && initialMinutes !== null) {
      const prevPatch: TaskPatch = {
        due_at: task.due_at,
        all_day: task.all_day,
        recurrence_local_time: task.recurrence_local_time,
      };
      actions.update(task.id, {
        due_at: instantFor(current, null, task.timezone),
        all_day: true,
        ...(task.recurrence_rule ? { recurrence_local_time: null } : {}),
      });
      setMinutes(null);
      showToast('시간을 해제했습니다.', {
        actionLabel: '실행 취소',
        onAction: () => actions.update(task.id, prevPatch),
      });
    } else {
      setMinutes(null);
    }
  };

  const clearRepeatRow = () => {
    if (!task.recurrence_rule) return;
    haptic.tap();
    const prevPatch: TaskPatch = {
      recurrence_rule: task.recurrence_rule,
      recurrence_mode: task.recurrence_mode,
      recurrence_local_time: task.recurrence_local_time,
    };
    actions.update(task.id, { recurrence_rule: null, recurrence_mode: 'schedule', recurrence_local_time: null });
    showToast('반복을 해제했습니다.', {
      actionLabel: '실행 취소',
      onAction: () => actions.update(task.id, prevPatch),
    });
  };

  const clearDurationRow = () => {
    haptic.tap();
    if (initialDuration !== null) {
      const prevDuration = task.duration_minutes;
      actions.update(task.id, { duration_minutes: null });
      setDuration(null);
      showToast('소요 시간을 지웠습니다.', {
        actionLabel: '실행 취소',
        onAction: () => actions.update(task.id, { duration_minutes: prevDuration }),
      });
    } else {
      setDuration(null);
    }
  };

  const nudgeMinutes = (delta: number) => {
    haptic.tap();
    setTimeText(null);
    setTimeError(false);
    const base = minutes ?? 9 * 60;
    stageMinutes((base + delta + 1440) % 1440);
  };

  const setMeridiem = (pm: boolean) => {
    if (minutes === null) return;
    const isPm = minutes >= 12 * 60;
    if (isPm === pm) return;
    haptic.tap();
    setTimeText(null);
    setTimeError(false);
    stageMinutes(pm ? minutes + 12 * 60 : minutes - 12 * 60);
  };

  const applyTypedTime = () => {
    if (typedMinutes === null) {
      haptic.warning();
      setTimeError(true);
      return;
    }
    haptic.tap();
    stageMinutes(typedMinutes);
    setTimeText(null);
    setTimeError(false);
  };

  const commitTimePane = () => {
    if (timeText !== null && timeText.trim() !== '' && typedMinutes === null) {
      haptic.warning();
      setTimeError(true);
      return;
    }
    const committedTyped = timeText !== null && typedMinutes !== null;
    const effectiveMin = committedTyped ? typedMinutes : minutes;
    setTimeText(null);
    setTimeError(false);
    if (effectiveMin !== initialMinutes || durationChanged || (!current && effectiveMin !== null)) {
      const overrideScope = committedTyped && effectiveMin !== null && task.recurrence_rule && task.all_day ? 'series' : undefined;
      choose(current ?? now, effectiveMin, overrideScope);
    } else {
      back();
    }
  };

  const commitDurationPane = () => {
    if (timeChanged) {
      choose(current ?? now);
    } else if (durationChanged) {
      applyDurationOnly(duration);
    } else {
      back();
    }
  };

  const tomorrow = now.add({ days: 1 });
  const isWeekendToday = now.dayOfWeek >= 6;
  const weekend = now.add({ days: (6 - now.dayOfWeek + 7) % 7 || 7 });
  const monday = now.add({ days: 8 - now.dayOfWeek });
  const hasCustomTime = minutes !== null && !timePresets.some((item) => item.minutes === minutes);
  const hasCustomDuration = duration !== null && !durationPresets.some((item) => item.minutes === duration);
  const hasEffectiveDate = !!current || minutes !== null;
  const reminder = reminderSummary(reminderOverrides.tasks[task.id], reminderSettings, minutes === null, timeFormat);
  const repeatLabel = describeRecurrence(task.recurrence_rule, task.recurrence_mode);
  const timeLabel = minutes !== null ? formatTime(minutes, timeFormat) : '종일';
  const durationLabel = duration !== null ? formatDurationMinutes(duration) : '없음';
  // The alert preview follows the time chosen here, before it is saved.
  const previewDue = useMemo(
    () => (current || minutes !== null ? instantFor(current ?? now, minutes, task.timezone) : null),
    [current, minutes, now, task.timezone],
  );
  const chevron = <Icon name="chevron-right" size={18} color={colors.textFaint} />;
  const subMaxHeight = height * 0.72;

  const stagedButtonLabel = timeChanged && durationChanged
    ? (current ? '시간·소요 시간 적용' : '오늘로 적용')
    : timeChanged
      ? (current ? '시간 적용' : '오늘로 적용')
      : '소요 시간 적용';

  const rowTrailing = (clearLabel: string | null, onClear?: () => void) => (
    <View style={styles.rowTrailing}>
      {clearLabel && onClear ? (
        <IconButton
          name="x" label={clearLabel} size={15} color={colors.textFaint}
          onPress={onClear} style={styles.clearBtn} />
      ) : null}
      {chevron}
    </View>
  );

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        if (timeText !== null) {
          setTimeText(null);
          setTimeError(false);
          return true;
        }
        if (typing) {
          setTyping(false);
          return true;
        }
        if (pane !== 'main') {
          back();
          return true;
        }
        onClose();
        return true;
      }

      if (matchesCombo(event, 'mod+enter')) {
        if (typing && parsedText?.patch) {
          applyTyped();
          return true;
        }
        if (timeText !== null && typedMinutes !== null) {
          applyTypedTime();
          return true;
        }
      }

      if (event.editing) return false;

      if (pane === 'main') {
        if (matchesCombo(event, '1') || matchesCombo(event, 't')) {
          choose(now);
          return true;
        }
        if (matchesCombo(event, '2') || matchesCombo(event, 'w')) {
          choose(tomorrow);
          return true;
        }
        if (matchesCombo(event, '3')) {
          choose(weekend);
          return true;
        }
        if (matchesCombo(event, '4')) {
          choose(monday);
          return true;
        }
        if (matchesCombo(event, '0') || matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
          if (current) {
            choose(null);
            return true;
          }
        }
        if (matchesCombo(event, 'i')) {
          setTyping((open) => !open);
          return true;
        }
        if (matchesCombo(event, 'r')) {
          setPane('repeat');
          return true;
        }
        if (REMINDERS_SUPPORTED && matchesCombo(event, 'b')) {
          setPane('reminder');
          return true;
        }
        if (matchesCombo(event, '+') || matchesCombo(event, '=')) {
          nudgeMinutes(15);
          return true;
        }
        if (matchesCombo(event, '-')) {
          nudgeMinutes(-15);
          return true;
        }
        if (matchesCombo(event, 'enter') && (timeChanged || durationChanged)) {
          applyStaged();
          return true;
        }
      }

      return true;
    },
    { priority: KEY_PRIORITY.sheet, enabled: visible },
  );

  return (
    <Sheet visible={visible} onClose={pane === 'main' ? onClose : back} title={paneTitles[pane]}>
      {/* The main pane stays mounted while another is shown, so coming back keeps the calendar's month and the chosen time. */}
      <ScrollView
        style={[{ maxHeight: height * 0.76 }, pane !== 'main' && styles.hidden]}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {task.recurrence_rule ? (
          <View style={styles.scopeToggle}>
            <Segmented<'occurrence' | 'series'>
              value={repeatScope}
              onChange={setRepeatScope}
              options={[
                { value: 'occurrence', label: '이번만' },
                { value: 'series', label: '이후 반복도' },
              ]} />
          </View>
        ) : null}

        {/* Four stable quick-date tiles */}
        <View style={styles.quickRow}>
          <QuickDateTile
            icon="sun"
            label="오늘"
            sub={weekdayName(now)}
            selected={!!current && current.equals(now)}
            onPress={() => choose(now)} />
          <QuickDateTile
            icon="sunrise"
            label="내일"
            sub={weekdayName(tomorrow)}
            selected={!!current && current.equals(tomorrow)}
            onPress={() => choose(tomorrow)} />
          <QuickDateTile
            icon="coffee"
            label={isWeekendToday ? '다음 주말' : '주말'}
            sub={weekdayName(weekend)}
            selected={!!current && current.equals(weekend)}
            onPress={() => choose(weekend)} />
          <QuickDateTile
            icon="arrow-right"
            label="다음 주"
            sub={weekdayName(monday)}
            selected={!!current && current.equals(monday)}
            onPress={() => choose(monday)} />
        </View>

        {typing ? (
          <View style={{ gap: space.sm, marginBottom: space.md }}>
            <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
              <TextInput
                value={when} onChangeText={setWhen} autoFocus placeholder="예: 오후 4시, 30분 후, 매주 월수금"
                placeholderTextColor={colors.textFaint} autoCapitalize="none" autoCorrect={false}
                returnKeyType="done" onSubmitEditing={applyTyped} accessibilityLabel="일정 직접 입력"
                style={[type.body, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, flex: 1 }]} />
              <Button label="적용" kind="secondary" onPress={applyTyped} disabled={!parsedText?.patch} style={{ minHeight: 46, paddingHorizontal: space.md }} />
            </View>
            {parsedText?.label ? <Txt variant="small" tone="muted">{parsedText.label}</Txt> : null}
            {parsedText?.error ? <Txt variant="small" tone="danger">{parsedText.error}</Txt> : null}
          </View>
        ) : (
          <Calendar initial={current ?? now} selected={current} today={now} onSelect={(date) => choose(date)} />
        )}

        {timeChanged || durationChanged ? (
          <Button label={stagedButtonLabel} onPress={applyStaged} style={{ minHeight: 44, marginTop: space.sm }} />
        ) : null}

        <View style={[styles.rows, { borderTopColor: colors.border }]}>
          <Row
            icon="clock" label="시간" detail={timeLabel}
            trailing={rowTrailing(minutes !== null ? '시간 해제' : null, clearTimeRow)}
            onPress={() => setPane('time')} />
          <Row
            icon="repeat" label="반복" detail={repeatLabel ?? '없음'}
            trailing={rowTrailing(task.recurrence_rule ? '반복 해제' : null, clearRepeatRow)}
            onPress={() => setPane('repeat')} />
          {REMINDERS_SUPPORTED ? (
            <Row
              icon={reminder.off ? 'bell-off' : 'bell'} label="알림" detail={hasEffectiveDate ? reminder.label : '날짜 필요'} trailing={chevron}
              onPress={() => setPane('reminder')} />
          ) : null}
          <Row
            icon="watch" label="소요 시간" detail={durationLabel}
            trailing={rowTrailing(duration !== null ? '소요 시간 지우기' : null, clearDurationRow)}
            onPress={() => setPane('duration')} />
          <Row
            icon="edit-3"
            label="직접 입력"
            detail={typing ? '닫기' : '텍스트로 입력'}
            onPress={() => setTyping((open) => !open)} />
          {current ? (
            <Row
              icon="slash"
              label="날짜 지우기"
              tone="danger"
              onPress={() => choose(null)} />
          ) : null}
        </View>
      </ScrollView>

      {pane === 'time' ? (
        <ScrollView style={{ maxHeight: subMaxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ gap: space.md }}>
            <BackRow onPress={back} />
            {task.recurrence_rule ? (
              <Segmented<'occurrence' | 'series'>
                value={repeatScope}
                onChange={setRepeatScope}
                options={[
                  { value: 'occurrence', label: '이번만' },
                  { value: 'series', label: '이후 반복도' },
                ]} />
            ) : null}
            <View style={styles.paneChips}>
              {hasCustomTime ? (
                <Chip icon="clock" label={formatTime(minutes, timeFormat)} selected onPress={() => setMinutes(minutes)} />
              ) : null}
              {timePresets.map((item) => {
                const label = item.minutes === null
                  ? item.label
                  : timeFormat === '24h' ? formatTime(item.minutes, '24h') : item.label;
                return (
                  <Chip
                    key={item.label} icon={item.minutes === null ? undefined : 'clock'} label={label}
                    selected={minutes === item.minutes}
                    onPress={() => {
                      stageMinutes(item.minutes);
                      setTimeText(null);
                      setTimeError(false);
                    }} />
                );
              })}
              <Chip icon="fast-forward" label="+1시간" onPress={stagePlusOneHour} />
            </View>

            {minutes !== null ? (
              <View style={[styles.adjustCard, { backgroundColor: colors.surfaceMuted }]}>
                <Pressable
                  accessibilityRole="button" accessibilityLabel={formatTime(minutes, timeFormat) + ', 눌러서 시간 직접 입력'} hitSlop={6}
                  onPress={() => {
                    setTimeError(false);
                    setTimeText((open) => (open === null ? timeInputText(minutes, timeFormat) : null));
                  }}
                  style={({ pressed }) => [styles.adjustCenter, pressed && { opacity: 0.65 }]}>
                  <Txt variant="heading" tone="accent" tabular>{formatTime(minutes, timeFormat)}</Txt>
                  <Txt variant="meta" tone="faint">직접 입력</Txt>
                </Pressable>
                <View style={styles.adjustControls}>
                  <View style={styles.meridiemRow}>
                    <Chip label="오전" selected={minutes < 12 * 60} onPress={() => setMeridiem(false)} style={styles.compactChip} />
                    <Chip label="오후" selected={minutes >= 12 * 60} onPress={() => setMeridiem(true)} style={styles.compactChip} />
                  </View>
                  <View style={styles.nudgeRow}>
                    <Pressable
                      accessibilityRole="button" accessibilityLabel="15분 앞당기기" hitSlop={4}
                      onPress={() => nudgeMinutes(-15)}
                      style={({ pressed }) => [
                        styles.nudgeBtn,
                        { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
                      ]}>
                      <Txt variant="smallStrong" tabular>-15분</Txt>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button" accessibilityLabel="15분 미루기" hitSlop={4}
                      onPress={() => nudgeMinutes(15)}
                      style={({ pressed }) => [
                        styles.nudgeBtn,
                        { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
                      ]}>
                      <Txt variant="smallStrong" tabular>+15분</Txt>
                    </Pressable>
                  </View>
                </View>
              </View>
            ) : (
              <View style={{ flexDirection: 'row' }}>
                <Chip
                  icon="edit-2" label="시간 직접 입력"
                  onPress={() => {
                    setTimeError(false);
                    setTimeText(timeInputText(9 * 60, timeFormat));
                  }} />
              </View>
            )}

            {timeText !== null ? (
              <View style={{ gap: space.xs }}>
                <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
                  <TextInput
                    value={timeText}
                    onChangeText={(next) => {
                      setTimeText(next);
                      setTimeError(false);
                    }}
                    autoFocus selectTextOnFocus keyboardType="default" maxLength={16}
                    autoCapitalize="none" autoCorrect={false}
                    placeholder="17:30, 오후 5시 반, 정오" placeholderTextColor={colors.textFaint} returnKeyType="done" onSubmitEditing={applyTypedTime}
                    accessibilityLabel="시간 입력 (예: 17:30, 오후 5시 반, 정오)"
                    style={[
                      type.bodyStrong,
                      styles.input,
                      styles.timeInput,
                      {
                        backgroundColor: colors.surface,
                        borderColor: timeError || (timeText.trim() !== '' && typedMinutes === null) ? colors.danger : colors.border,
                        color: colors.text,
                        flex: 1,
                      },
                    ]} />
                  <Button label="확인" kind="secondary" onPress={applyTypedTime} disabled={typedMinutes === null} style={{ minHeight: 44, paddingHorizontal: space.md }} />
                </View>
                <Txt
                  variant="caption" tone={typedMinutes !== null ? 'accent' : (timeError || timeText.trim() ? 'danger' : 'muted')}
                  accessibilityLiveRegion="polite">
                  {typedMinutes !== null
                    ? formatTime(typedMinutes, timeFormat)
                    : timeError
                      ? '올바른 시간을 입력해 주세요 (예: 17:30, 오후 5시 반, 정오)'
                      : '예: 17:30, 오후 5시 반, 정오'}
                </Txt>
              </View>
            ) : null}

            <View style={{ gap: space.xs }}>
              <Button label={current ? '적용' : '오늘로 적용'} onPress={commitTimePane} />
              {minutes !== null ? (
                <Button
                  label="시간 해제 (종일)" kind="ghost" icon="x"
                  onPress={() => {
                    setMinutes(null);
                    setTimeText(null);
                    setTimeError(false);
                  }}
                  style={{ minHeight: 40 }} />
              ) : null}
            </View>
          </View>
        </ScrollView>
      ) : null}

      {pane === 'duration' ? (
        <ScrollView style={{ maxHeight: subMaxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ gap: space.md }}>
            <BackRow onPress={back} />
            <View style={styles.paneChips}>
              {hasCustomDuration ? (
                <Chip icon="clock" label={formatDurationMinutes(duration)} selected onPress={() => setDuration(duration)} />
              ) : null}
              {durationPresets.map((item) => (
                <Chip
                  key={item.label} icon={item.minutes === null ? 'slash' : 'clock'} label={item.label}
                  selected={duration === item.minutes}
                  onPress={() => setDuration(item.minutes)} />
              ))}
            </View>
            <Button label="적용" onPress={commitDurationPane} />
          </View>
        </ScrollView>
      ) : null}

      {pane === 'reminder' ? (
        <ScrollView style={{ maxHeight: subMaxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ gap: space.md }}>
            <BackRow onPress={back} />
            {!hasEffectiveDate ? (
              <View style={[styles.reminderGuard, { backgroundColor: colors.surfaceMuted }]}>
                <Icon name="calendar" size={16} color={colors.textMuted} />
                <Txt variant="small" tone="muted" style={{ flex: 1 }}>
                  알림을 설정하려면 먼저 날짜를 정해 주세요.
                </Txt>
                <Button label="날짜 선택" kind="secondary" onPress={back} style={{ minHeight: 36, paddingHorizontal: space.md }} />
              </View>
            ) : (
              <TaskReminderPicker
                taskId={task.id} allDay={minutes === null} dueAt={previewDue} timezone={task.timezone}
                repeats={!!task.recurrence_rule} onPicked={back} onOpenSettings={onClose} />
            )}
          </View>
        </ScrollView>
      ) : null}

      {pane === 'repeat' ? (
        <ScrollView style={{ maxHeight: subMaxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ gap: space.md }}>
            <BackRow onPress={back} />
            <RepeatPicker
              currentRule={task.recurrence_rule} currentMode={task.recurrence_mode}
              dueAt={previewDue ?? task.due_at} timezone={task.timezone} allDay={minutes === null}
              localTime={minutes === null ? null : localTimeString(minutes)}
              onSelect={applyRepeat} />
          </View>
        </ScrollView>
      ) : null}
    </Sheet>
  );
}

/** Returns from sub-panes back to the date calendar. */
function BackRow({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel="일정으로 돌아가기" hitSlop={8} onPress={onPress}
      style={({ pressed }) => [styles.back, pressed && { opacity: 0.6 }]}>
      <Icon name="chevron-left" size={18} color={colors.accentText} />
      <Txt variant="smallStrong" tone="accent">일정</Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scopeToggle: { marginBottom: space.sm },
  quickRow: { flexDirection: 'row', gap: space.xs, marginBottom: space.md },
  quickTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.sm,
    paddingHorizontal: 4,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: 2,
    minHeight: 62,
  },
  paneChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  adjustCard: {
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderRadius: radius.md,
    gap: space.sm,
  },
  adjustCenter: { alignItems: 'center', gap: 2 },
  adjustControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  meridiemRow: { flexDirection: 'row', gap: 6 },
  compactChip: { minHeight: 34, paddingHorizontal: 12 },
  nudgeRow: { flexDirection: 'row', gap: 6 },
  nudgeBtn: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: { minHeight: 46, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
  timeInput: { minWidth: 112, textAlign: 'center' },
  rows: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: space.sm },
  rowTrailing: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  clearBtn: { width: 36, height: 36, borderRadius: 18 },
  reminderGuard: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.md,
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start' },
  hidden: { display: 'none' },
});
