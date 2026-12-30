import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { MonthCalendar } from '@/components/MonthCalendar';
import { Button, Chip, Icon, Row, Segmented, Sheet, Txt } from '@/components/ui';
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
import { restoredSchedule, seriesPatches } from './scheduleUndo';
import { PageHead, Tile, Tiles } from './Tiles';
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

type Pane = 'main' | 'time' | 'duration' | 'reminder' | 'repeat' | 'typed';
const paneTitles: Record<Pane, string> = {
  main: '일정 바꾸기',
  time: '시간',
  duration: '소요 시간',
  reminder: '알림',
  repeat: '반복',
  typed: '직접 입력',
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
export function ScheduleSheet({ task, startAt, onClose, onPick }: {
  task: Task | null; onClose: () => void; onPick: SchedulePickHandler;
  /** Opens on the time, with this one already chosen; nothing is saved before 적용. */
  startAt?: number;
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
  return <ScheduleContent key={`${lastTask.id}-${openId}`} visible={!!task} task={lastTask} startAt={startAt} onClose={onClose} onPick={onPick} />;
}

/** The days most tasks move to. `extra` tiles follow them, two at a time, so the lines stay full. */
export function QuickDays({ now, current, extra, onPick }: {
  now: PlainDate; current?: PlainDate | null; extra?: ReactNode; onPick: (date: PlainDate) => void;
}) {
  const weekend = now.add({ days: (6 - now.dayOfWeek + 7) % 7 || 7 });
  const days = [
    { icon: 'sun', label: '오늘', date: now },
    { icon: 'sunrise', label: '내일', date: now.add({ days: 1 }) },
    { icon: 'coffee', label: now.dayOfWeek >= 6 ? '다음 주말' : '주말', date: weekend },
    { icon: 'arrow-right', label: '다음 주', date: now.add({ days: 8 - now.dayOfWeek }) },
  ] as const;
  return (
    <Tiles ruler="다음 주말" columns={extra ? [3, 2] : [4, 2]}>
      {days.map((day) => (
        <Tile
          key={day.label} icon={day.icon} label={day.label} sub={weekdayName(day.date)}
          selected={current === undefined ? undefined : !!current && current.equals(day.date)} onPress={() => onPick(day.date)} />
      ))}
      {extra}
    </Tiles>
  );
}

function ScheduleContent({ visible, task: opened, startAt, onClose, onPick }: {
  visible: boolean; task: Task; startAt?: number; onClose: () => void; onPick: SchedulePickHandler;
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
  const [minutes, setMinutes] = useState<number | null>(startAt ?? initialMinutes);
  const [duration, setDuration] = useState<number | null>(initialDuration);
  // Sync staged values when the underlying task changes externally without clobbering unsaved edits.
  const [trackedInitial, setTrackedInitial] = useState({ minutes: initialMinutes, duration: initialDuration });
  if (trackedInitial.minutes !== initialMinutes || trackedInitial.duration !== initialDuration) {
    const prev = trackedInitial;
    setTrackedInitial({ minutes: initialMinutes, duration: initialDuration });
    if (minutes === prev.minutes) setMinutes(initialMinutes);
    if (duration === prev.duration) setDuration(initialDuration);
  }
  const [pane, setPane] = useState<Pane>(startAt === undefined ? 'main' : 'time');
  const [when, setWhen] = useState('');
  // For repeating tasks: edit only this occurrence ("이번만") or shift the whole series ("이후 반복도").
  const [repeatScope, setRepeatScope] = useState<'occurrence' | 'series'>(
    startAt !== undefined && task.recurrence_rule && task.all_day ? 'series' : 'occurrence');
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
      if (leftover) return { error: `‘${leftover}’ 부분은 인식하지 못했어요.` };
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
      showToast(formatted ? `반복 일정을 ‘${formatted}’ 기준으로 바꿨어요.` : '반복 일정을 바꿨어요.', {
        actionLabel: '실행 취소',
        onAction: () => {
          for (const patch of restoredSchedule(prevSnapshot)) taskActions.update(target.id, patch);
          if (hasDurationChange) taskActions.update(target.id, { duration_minutes: prevSnapshot.duration_minutes });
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
    showToast(label ? `소요 시간을 ${label}${josa(label, '으로/로')} 설정했어요.` : '소요 시간을 지웠어요.', {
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
    for (const patch of seriesPatches(task, parsedText.patch)) actions.update(task.id, patch);
    if (parsedText.extraDuration) {
      actions.update(task.id, { duration_minutes: parsedText.extraDuration });
    }
    haptic.success();
    showToast(`일정을 ‘${parsedText.label}’${josa(parsedText.label, '으로/로')} 바꿨어요.`, {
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
          for (const patch of restoredSchedule(prevSnapshot)) actions.update(task.id, patch);
          if (parsedText.patch && 'duration_minutes' in parsedText.patch) {
            actions.update(task.id, { duration_minutes: prevSnapshot.duration_minutes });
          }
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
    setPane(pane === 'duration' ? 'time' : 'main');
  }, [pane, timeText, typedMinutes, stageMinutes]);

  /** The time being typed goes along to 소요 시간; one that can't be read stays, marked, as with 적용. */
  const openDuration = () => {
    if (timeText !== null) {
      if (typedMinutes === null) {
        haptic.warning();
        setTimeError(true);
        return;
      }
      stageMinutes(typedMinutes);
      setTimeText(null);
      setTimeError(false);
    }
    setPane('duration');
  };

  // The two clears save at once, with an undo, and come back to the days. The 종일 and 없음 choices wait for 적용.
  const clearTime = () => {
    if (!current || initialMinutes === null) return;
    haptic.tap();
    setTimeText(null);
    setTimeError(false);
    const before = restoredSchedule(task);
    for (const patch of seriesPatches(task, {
      due_at: instantFor(current, null, task.timezone),
      all_day: true,
      ...(task.recurrence_rule ? { recurrence_local_time: null } : {}),
    })) actions.update(task.id, patch);
    setMinutes(null);
    setPane('main');
    showToast('시간을 지웠어요.', {
      actionLabel: '실행 취소',
      onAction: () => { for (const patch of before) actions.update(task.id, patch); },
    });
  };

  const clearDuration = () => {
    if (initialDuration === null) return;
    haptic.tap();
    const before = task.duration_minutes;
    actions.update(task.id, { duration_minutes: null });
    setDuration(null);
    setPane('main');
    showToast('소요 시간을 지웠어요.', {
      actionLabel: '실행 취소',
      onAction: () => actions.update(task.id, { duration_minutes: before }),
    });
  };

  const clearRepeat = () => {
    if (!task.recurrence_rule) return;
    haptic.tap();
    const before = restoredSchedule(task);
    actions.update(task.id, { recurrence_rule: null, recurrence_mode: 'schedule', recurrence_local_time: null });
    showToast('반복을 해제했어요.', {
      actionLabel: '실행 취소',
      onAction: () => { for (const patch of before) actions.update(task.id, patch); },
    });
  };

  const applyRepeat = (rule: string | null, mode: RecurrenceMode) => {
    if (!rule) {
      clearRepeat();
      back();
      return;
    }
    const basePatch = repeatPatch(task, rule, mode, dayStartHour);
    const extra: Exclude<TaskPatch, { preserve_recurrence: true }> = {};
    if (timeChanged || (!task.due_at && minutes !== null)) {
      extra.due_at = instantFor(current ?? now, minutes, task.timezone);
      extra.all_day = minutes === null;
      extra.recurrence_local_time = minutes === null ? null : localTimeString(minutes);
    }
    if (durationChanged) {
      extra.duration_minutes = duration;
    }
    const base = basePatch && !('preserve_recurrence' in basePatch) ? basePatch : {};
    const patch: TaskPatch = { ...base, ...extra };
    if (Object.keys(patch).length > 0) {
      actions.update(task.id, patch);
      haptic.tap();
    }
    back();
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

  /** 적용, or Enter in the field. A typed time that can't be read saves nothing and leaves the sheet open. */
  const commitTimePane = () => {
    if (timeText !== null && typedMinutes === null) {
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
  const weekend = now.add({ days: (6 - now.dayOfWeek + 7) % 7 || 7 });
  const monday = now.add({ days: 8 - now.dayOfWeek });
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
  const subMaxHeight = height * 0.72;

  const stagedButtonLabel = timeChanged && durationChanged
    ? (current ? '시간·소요 시간 적용' : '오늘로 적용')
    : timeChanged
      ? (current ? '시간 적용' : '오늘로 적용')
      : '소요 시간 적용';

  const scopeChoice = task.recurrence_rule ? (
    <Segmented<'occurrence' | 'series'>
      value={repeatScope}
      onChange={setRepeatScope}
      options={[
        { value: 'occurrence', label: '이번만' },
        { value: 'series', label: '이후 반복도' },
      ]} />
  ) : null;
  const head = <PageHead title={paneTitles[pane]} onBack={back} backLabel={pane === 'duration' ? '시간으로 돌아가기' : '일정으로 돌아가기'} />;

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        if (timeText !== null) {
          setTimeText(null);
          setTimeError(false);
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
        if (pane === 'typed' && parsedText?.patch) {
          applyTyped();
          return true;
        }
        if (timeText !== null && typedMinutes !== null) {
          commitTimePane();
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
          setPane('typed');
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
    <Sheet visible={visible} onClose={onClose} onBack={pane === 'main' || (pane === 'time' && startAt !== undefined) ? undefined : back}>
      {/* The main pane stays mounted while another is shown, so coming back keeps the calendar's month and the chosen time. */}
      <ScrollView
        style={[{ maxHeight: height * 0.8 }, pane !== 'main' && styles.hidden]}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <PageHead title={paneTitles.main} action={{ icon: 'edit-3', label: paneTitles.typed, onPress: () => setPane('typed') }} />
        <View style={styles.main}>
          {scopeChoice}
          <QuickDays now={now} current={current} onPick={choose} />
          <Calendar initial={current ?? now} selected={current} today={now} onSelect={(date) => choose(date)} />
          <Tiles ruler="오전 10:30" columns={REMINDERS_SUPPORTED ? [3] : [2]}>
            <Tile icon="clock" label="시간" value={timeLabel} onPress={() => setPane('time')} />
            <Tile icon="repeat" label="반복" value={repeatLabel ?? '없음'} onPress={() => setPane('repeat')} />
            {REMINDERS_SUPPORTED ? (
              <Tile
                icon={reminder.off ? 'bell-off' : 'bell'} label="알림" value={hasEffectiveDate ? reminder.label : '날짜 필요'}
                onPress={() => setPane('reminder')} />
            ) : null}
          </Tiles>
          {timeChanged || durationChanged ? <Button label={stagedButtonLabel} onPress={applyStaged} /> : null}
          {current ? <Button kind="ghost" label="날짜 없음" onPress={() => choose(null)} style={styles.clear} /> : null}
        </View>
      </ScrollView>

      {pane === 'typed' ? (
        <View style={{ gap: space.md }}>
          {head}
          {scopeChoice}
          <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
            <TextInput
              value={when} onChangeText={setWhen} autoFocus placeholder="예: 오후 4시, 30분 후, 매주 월수금"
              placeholderTextColor={colors.textFaint} autoCapitalize="none" autoCorrect={false}
              returnKeyType="done" onSubmitEditing={applyTyped} accessibilityLabel="일정 직접 입력"
              style={[type.body, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, flex: 1 }]} />
            <Button label="적용" onPress={applyTyped} disabled={!parsedText?.patch} style={{ paddingHorizontal: space.lg }} />
          </View>
          {parsedText?.label ? <Txt variant="small" tone="muted">{parsedText.label}</Txt> : null}
          {parsedText?.error ? <Txt variant="small" tone="danger">{parsedText.error}</Txt> : null}
        </View>
      ) : null}

      {pane === 'time' ? (
        <ScrollView style={{ maxHeight: subMaxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ gap: space.md }}>
            {head}
            {scopeChoice}
            <Tiles ruler="오후 9시" columns={[3, 2]}>
              {timePresets.map((item) => (
                <Tile
                  key={item.label} label={item.minutes !== null && timeFormat === '24h' ? formatTime(item.minutes, '24h') : item.label}
                  selected={minutes === item.minutes}
                  onPress={() => {
                    stageMinutes(item.minutes);
                    setTimeText(null);
                    setTimeError(false);
                  }} />
              ))}
            </Tiles>

            <View style={[styles.adjustCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Pressable
                accessibilityRole="button" accessibilityLabel={timeLabel + ', 눌러서 시간 직접 입력'}
                onPress={() => {
                  setTimeError(false);
                  setTimeText((open) => (open === null ? timeInputText(minutes ?? 9 * 60, timeFormat) : null));
                }}
                style={({ pressed }) => [styles.adjustCenter, pressed && { opacity: 0.65 }]}>
                <Txt variant="heading" tone={minutes === null ? 'muted' : 'accent'} tabular>{timeLabel}</Txt>
                <Txt variant="small" tone="muted">직접 입력</Txt>
              </Pressable>
              {minutes !== null ? (
                <Segmented<'am' | 'pm'>
                  value={minutes < 12 * 60 ? 'am' : 'pm'} onChange={(half) => setMeridiem(half === 'pm')}
                  options={[{ value: 'am', label: '오전' }, { value: 'pm', label: '오후' }]} />
              ) : null}
              <Tiles ruler="+1시간" columns={[3]}>
                <Tile label="-15분" accessibilityLabel="15분 앞당기기" onPress={() => nudgeMinutes(-15)} />
                <Tile label="+15분" accessibilityLabel="15분 미루기" onPress={() => nudgeMinutes(15)} />
                <Tile label="+1시간" onPress={stagePlusOneHour} />
              </Tiles>
            </View>

            {timeText !== null ? (
              <View style={{ gap: space.xs }}>
                <View style={{ flexDirection: 'row' }}>
                  <TextInput
                    value={timeText}
                    onChangeText={(next) => {
                      setTimeText(next);
                      setTimeError(false);
                    }}
                    autoFocus selectTextOnFocus keyboardType="default" maxLength={16}
                    autoCapitalize="none" autoCorrect={false}
                    placeholder="17:30, 오후 5시 반, 정오" placeholderTextColor={colors.textFaint} returnKeyType="done" onSubmitEditing={commitTimePane}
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
                </View>
                <Txt
                  variant="caption" tone={typedMinutes !== null ? 'accent' : (timeError || timeText.trim() ? 'danger' : 'muted')}
                  accessibilityLiveRegion="polite">
                  {typedMinutes !== null
                    ? formatTime(typedMinutes, timeFormat)
                    : timeError
                      ? '올바른 시간을 입력해 주세요. (예: 17:30, 오후 5시 반, 정오)'
                      : '예: 17:30, 오후 5시 반, 정오'}
                </Txt>
              </View>
            ) : null}

            <Row
              icon="watch" label="소요 시간" detail={durationLabel} trailing={<Icon name="chevron-right" size={18} color={colors.textFaint} />}
              onPress={openDuration} />
            <Button label={current ? '적용' : '오늘로 적용'} onPress={commitTimePane} />
            {current && initialMinutes !== null ? <Button kind="ghost" label="시간 지우기" onPress={clearTime} style={styles.clear} /> : null}
          </View>
        </ScrollView>
      ) : null}

      {pane === 'duration' ? (
        <ScrollView style={{ maxHeight: subMaxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ gap: space.md }}>
            {head}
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
            {initialDuration !== null ? <Button kind="ghost" label="소요 시간 지우기" onPress={clearDuration} style={styles.clear} /> : null}
          </View>
        </ScrollView>
      ) : null}

      {pane === 'reminder' ? (
        <ScrollView style={{ maxHeight: subMaxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ gap: space.md }}>
            {head}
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
            {head}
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

const styles = StyleSheet.create({
  main: { gap: space.md },
  clear: { alignSelf: 'center', minHeight: 44 },
  paneChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  adjustCard: { padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, gap: space.md },
  adjustCenter: { alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: 48 },
  input: { minHeight: 46, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
  timeInput: { minWidth: 112, textAlign: 'center' },
  reminderGuard: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.md,
  },
  hidden: { display: 'none' },
});
