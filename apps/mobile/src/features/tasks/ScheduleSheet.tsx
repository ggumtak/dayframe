import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { MonthCalendar } from '@/components/MonthCalendar';
import { Button, Chip, Icon, IconButton, Row, Sheet, Txt } from '@/components/ui';
import { useTaskActions, useTaskIndex } from '@/data/tasks';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { parseErrorMessage } from '@/features/quick-add/messages';
import { reminderSummary } from '@/features/reminders/lead';
import { useReminderOverrides } from '@/features/reminders/overrides';
import { TaskReminderPicker } from '@/features/reminders/ReminderChips';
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
import { parseTimeInput, timeInputText } from './timeInput';
import { localTimeString, type RescheduleOptions } from './useTaskFlow';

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

/** Supports both prefix ("오후 5시", "pm 5") and suffix ("5pm", "5:30pm") forms alongside 24h ("17:30", "1730"). */
function parseFlexibleTimeInput(text: string): number | null {
  const trimmed = text.trim();
  const direct = parseTimeInput(trimmed);
  if (direct !== null) return direct;
  const suffix = /^(\d{1,2}(?::\d{1,2})?)\s*(am|pm)$/i.exec(trimmed);
  if (suffix) return parseTimeInput(`${suffix[2]} ${suffix[1]}`);
  return null;
}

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
 * Date, time, duration, alert and repeat in one clean sheet. One compact row of essential quick dates sits above
 * the immediately visible monthly calendar, followed by quiet option rows that swap in-place to their sub-panes.
 */
export function ScheduleSheet({ task, onClose, onPick }: {
  task: Task | null; onClose: () => void; onPick: SchedulePickHandler;
}) {
  if (!task) return null;
  // Keyed by task only, so an edit made from inside the sheet (a repeat) does not close and reopen it.
  return <ScheduleContent key={task.id} task={task} onClose={onClose} onPick={onPick} />;
}

function QuickDateTile({
  icon,
  label,
  sub,
  selected,
  onPress,
}: {
  icon: 'sun' | 'sunrise' | 'arrow-right' | 'coffee' | 'slash';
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

function ScheduleContent({ task: opened, onClose, onPick }: {
  task: Task; onClose: () => void; onPick: SchedulePickHandler;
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
  // When the saved schedule changes underneath (a repeat set on an undated task), the staged selection follows it.
  const scheduleKey = (task.due_at ?? '') + '|' + task.all_day + '|' + String(initialDuration ?? '');
  const [shownFor, setShownFor] = useState(scheduleKey);
  if (shownFor !== scheduleKey) {
    setShownFor(scheduleKey);
    setMinutes(initialMinutes);
    setDuration(initialDuration);
  }
  const [pane, setPane] = useState<Pane>('main');
  const [typing, setTyping] = useState(false);
  const [when, setWhen] = useState('');
  // The exact-time field's text while it is open inside the time pane.
  const [timeText, setTimeText] = useState<string | null>(null);
  const timeChanged = minutes !== initialMinutes;
  const durationChanged = duration !== initialDuration;

  const parsedText = useMemo(() => {
    if (!when.trim()) return null;
    try {
      const { task: parsed, tokens } = analyzeTask({ text: when + ' ' + PLACEHOLDER, timezone: task.timezone });
      const leftover = parsed.title.replace(PLACEHOLDER, '').trim();
      if (leftover) return { error: `‘${leftover}’ 부분은 인식하지 못했습니다.` };
      if (!parsed.due_at && !parsed.duration_minutes) return { error: '날짜나 시간, 소요 시간을 함께 입력해 주세요.' };

      const hasDateToken = tokens.some((token) => token.kind === 'date');
      const hasTimeToken = tokens.some((token) => token.kind === 'time');
      const hasRecurrenceToken = tokens.some((token) => token.kind === 'recurrence');

      // If the user typed only a time (e.g. "오후 4시") on an existing dated task, keep its current date.
      let dueAt = parsed.due_at;
      let allDay = parsed.all_day;
      let localTime = parsed.recurrence_local_time ?? null;
      if (parsed.due_at && !hasDateToken && !hasRecurrenceToken && hasTimeToken && current) {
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

      const patch: TaskPatch = {
        ...(dueAt ? {
          due_at: dueAt,
          all_day: allDay,
          recurrence_rule: nextRule,
          recurrence_mode: nextMode,
          recurrence_local_time: nextRule ? (allDay ? null : localTime ?? task.recurrence_local_time) : null,
        } : {}),
        ...(parsed.duration_minutes ? { duration_minutes: parsed.duration_minutes } : {}),
      };
      const label = [
        dueAt ? formatDue({ due_at: dueAt, all_day: allDay, timezone: task.timezone }, timeFormat) : null,
        parsed.duration_minutes ? formatDurationMinutes(parsed.duration_minutes) : null,
        describeRecurrence(nextRule, nextMode),
      ].filter(Boolean).join(' · ');
      return { patch, label };
    } catch (error) {
      return { error: parseErrorMessage(error) ?? '날짜나 시간을 입력해 주세요.' };
    }
  }, [when, task.timezone, task.recurrence_rule, task.recurrence_mode, task.recurrence_local_time, current, timeFormat]);

  // Day taps read the latest selection through a ref, so the calendar's callback never changes and it is not re-rendered.
  const latest = useRef({ task, minutes, duration, durationChanged, onPick, onClose });
  useEffect(() => {
    latest.current = { task, minutes, duration, durationChanged, onPick, onClose };
  });
  const choose = useCallback((date: PlainDate | null, overrideMinutes?: number | null) => {
    const {
      task: target,
      minutes: stagedTime,
      duration: stagedDuration,
      durationChanged: hasDurationChange,
      onPick: pick,
      onClose: close,
    } = latest.current;
    const effectiveMinutes = overrideMinutes !== undefined ? overrideMinutes : stagedTime;
    const options = hasDurationChange ? { durationMinutes: stagedDuration } : undefined;
    pick(target, date, date ? effectiveMinutes : undefined, options);
    close();
  }, []);

  const applyDurationOnly = () => {
    const prevDuration = task.duration_minutes;
    actions.update(task.id, { duration_minutes: duration });
    haptic.success();
    const label = duration ? formatDurationMinutes(duration) : null;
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

  const applyPlusOneHour = () => {
    if (minutes !== null) {
      const baseDate = current ?? now;
      const total = minutes + 60;
      const targetDate = total >= 1440 ? baseDate.add({ days: 1 }) : baseDate;
      choose(targetDate, total % 1440);
      return;
    }
    const nextHour = Temporal.Now.zonedDateTimeISO(task.timezone).add({ hours: 1 });
    choose(nextHour.toPlainDate(), nextHour.hour * 60 + nextHour.minute);
  };

  const applyTyped = () => {
    if (!parsedText?.patch) return;
    const prevPatch: TaskPatch = {
      due_at: task.due_at,
      all_day: task.all_day,
      recurrence_rule: task.recurrence_rule,
      recurrence_mode: task.recurrence_mode,
      recurrence_local_time: task.recurrence_local_time,
      duration_minutes: task.duration_minutes,
    };
    actions.update(task.id, parsedText.patch);
    haptic.success();
    showToast(`일정을 ‘${parsedText.label}’${josa(parsedText.label, '으로/로')} 바꿨습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => actions.update(task.id, prevPatch),
    });
    onClose();
  };

  const back = useCallback(() => {
    setTimeText(null);
    setPane('main');
  }, []);

  const applyRepeat = (rule: string | null, mode: RecurrenceMode) => {
    const patch = repeatPatch(task, rule, mode);
    if (patch) {
      actions.update(task.id, patch);
      haptic.tap();
    }
    back();
  };

  const nudgeMinutes = (delta: number) => {
    haptic.tap();
    const base = minutes ?? 9 * 60;
    setMinutes((base + delta + 1440) % 1440);
  };

  const typedMinutes = timeText === null ? null : parseFlexibleTimeInput(timeText);
  const applyTypedTime = () => {
    if (typedMinutes === null) return;
    haptic.tap();
    setMinutes(typedMinutes);
    setTimeText(null);
  };

  const tomorrow = now.add({ days: 1 });
  const isWeekendToday = now.dayOfWeek >= 6;
  const weekend = now.add({ days: (6 - now.dayOfWeek + 7) % 7 || 7 });
  const monday = now.add({ days: 8 - now.dayOfWeek });
  const hasCustomTime = minutes !== null && !timePresets.some((item) => item.minutes === minutes);
  const hasCustomDuration = duration !== null && !durationPresets.some((item) => item.minutes === duration);
  const reminder = reminderSummary(reminderOverrides.tasks[task.id], reminderSettings, minutes === null);
  const repeatLabel = describeRecurrence(task.recurrence_rule, task.recurrence_mode);
  const timeLabel = minutes !== null ? formatTime(minutes, timeFormat) : '종일';
  const durationLabel = duration !== null ? formatDurationMinutes(duration) : '없음';
  // The alert preview follows the time chosen here, before it is saved.
  const previewDue = useMemo(() => (current ? instantFor(current, minutes, task.timezone) : null), [current, minutes, task.timezone]);
  const chevron = <Icon name="chevron-right" size={18} color={colors.textFaint} />;

  const stagedButtonLabel = timeChanged && durationChanged
    ? (current ? '시간·소요 시간 적용' : '오늘로 적용')
    : timeChanged
      ? (current ? '시간 적용' : '오늘로 적용')
      : '소요 시간 적용';

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        if (timeText !== null) {
          setTimeText(null);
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
        if (Platform.OS === 'android' && matchesCombo(event, 'b')) {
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
    { priority: KEY_PRIORITY.sheet },
  );

  return (
    <Sheet visible onClose={pane === 'main' ? onClose : back} title={paneTitles[pane]}>
      {/* The main pane stays mounted while another is shown, so coming back keeps the calendar's month and the chosen time. */}
      <ScrollView
        style={[{ maxHeight: height * 0.76 }, pane !== 'main' && styles.hidden]}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {/* Single crisp row of 4 core date shortcuts */}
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
            icon="arrow-right"
            label="다음 주"
            sub={weekdayName(monday)}
            selected={!!current && current.equals(monday)}
            onPress={() => choose(monday)} />
          {current ? (
            <QuickDateTile
              icon="slash"
              label="날짜 없음"
              onPress={() => choose(null)} />
          ) : (
            <QuickDateTile
              icon="coffee"
              label={isWeekendToday ? '다음 주말' : '주말'}
              sub={weekdayName(weekend)}
              onPress={() => choose(weekend)} />
          )}
        </View>

        {typing ? (
          <View style={{ gap: space.sm, marginBottom: space.md }}>
            <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
              <TextInput
                value={when} onChangeText={setWhen} autoFocus placeholder="예: 오후 4시, 30분 후, 매주 월수금"
                placeholderTextColor={colors.textFaint} autoCapitalize="none" autoCorrect={false}
                returnKeyType="done" onSubmitEditing={applyTyped} accessibilityLabel="일정 직접 입력"
                style={[type.body, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, flex: 1 }]} />
              <Button label="적용" onPress={applyTyped} disabled={!parsedText?.patch} style={{ minHeight: 46 }} />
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
          <Row icon="clock" label="시간" detail={timeLabel} trailing={chevron} onPress={() => setPane('time')} />
          <Row icon="repeat" label="반복" detail={repeatLabel ?? '없음'} trailing={chevron} onPress={() => setPane('repeat')} />
          {Platform.OS === 'android' ? (
            <Row
              icon={reminder.off ? 'bell-off' : 'bell'} label="알림" detail={reminder.label} trailing={chevron}
              onPress={() => setPane('reminder')} />
          ) : null}
          <Row icon="watch" label="소요 시간" detail={durationLabel} trailing={chevron} onPress={() => setPane('duration')} />
          <Row
            icon="edit-3"
            label="직접 입력"
            detail={typing ? '닫기' : '텍스트로 입력'}
            onPress={() => setTyping((open) => !open)} />
        </View>
      </ScrollView>

      {pane === 'time' ? (
        <View style={{ gap: space.md }}>
          <BackRow onPress={back} />
          <View style={styles.paneChips}>
            {hasCustomTime ? (
              <Chip icon="clock" label={formatTime(minutes, timeFormat)} selected onPress={() => setMinutes(minutes)} />
            ) : null}
            {timePresets.map((item) => (
              <Chip
                key={item.label} icon={item.minutes === null ? undefined : 'clock'} label={item.label}
                selected={minutes === item.minutes}
                onPress={() => {
                  setMinutes(item.minutes);
                  setTimeText(null);
                }} />
            ))}
            <Chip icon="fast-forward" label="+1시간" onPress={applyPlusOneHour} />
          </View>

          {minutes !== null ? (
            <View style={[styles.adjustRow, { backgroundColor: colors.surfaceMuted }]}>
              <IconButton
                name="minus" label="15분 앞당기기" size={16}
                onPress={() => nudgeMinutes(-15)}
                style={{ backgroundColor: colors.surface, width: 34, height: 34 }} />
              <Pressable
                accessibilityRole="button" accessibilityLabel={formatTime(minutes, timeFormat) + ', 눌러서 시간 직접 입력'} hitSlop={6}
                onPress={() => setTimeText((open) => (open === null ? timeInputText(minutes) : null))}
                style={({ pressed }) => [styles.adjustCenter, pressed && { opacity: 0.65 }]}>
                <Txt variant="heading" tone="accent" tabular>{formatTime(minutes, timeFormat)}</Txt>
                <Txt variant="meta" tone="faint">직접 입력</Txt>
              </Pressable>
              <IconButton
                name="plus" label="15분 미루기" size={16}
                onPress={() => nudgeMinutes(15)}
                style={{ backgroundColor: colors.surface, width: 34, height: 34 }} />
            </View>
          ) : (
            <Chip icon="edit-2" label="시간 직접 입력" onPress={() => setTimeText(timeInputText(9 * 60))} />
          )}

          {timeText !== null ? (
            <View style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
                <TextInput
                  value={timeText} onChangeText={setTimeText} autoFocus selectTextOnFocus keyboardType="default" maxLength={12}
                  autoCapitalize="none" autoCorrect={false}
                  placeholder="17:30, 오후 5시" placeholderTextColor={colors.textFaint} returnKeyType="done" onSubmitEditing={applyTypedTime}
                  accessibilityLabel="시간 입력 (예: 17:30, 오후 5시, 5pm)"
                  style={[type.bodyStrong, styles.input, styles.timeInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, flex: 1 }]} />
                <Button label="확인" onPress={applyTypedTime} disabled={typedMinutes === null} style={{ minHeight: 44 }} />
              </View>
              <Txt
                variant="caption" tone={typedMinutes !== null ? 'accent' : timeText.trim() ? 'danger' : 'muted'}
                accessibilityLiveRegion="polite">
                {typedMinutes !== null ? formatTime(typedMinutes, timeFormat) : '예: 17:30, 오후 5시, 5pm'}
              </Txt>
            </View>
          ) : null}

          <Button label="확인" onPress={back} />
        </View>
      ) : null}

      {pane === 'duration' ? (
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
                onPress={() => {
                  setDuration(item.minutes);
                  back();
                }} />
            ))}
          </View>
        </View>
      ) : null}

      {pane === 'reminder' ? (
        <View style={{ gap: space.md }}>
          <BackRow onPress={back} />
          <TaskReminderPicker
            taskId={task.id} allDay={minutes === null} dueAt={previewDue} timezone={task.timezone}
            repeats={!!task.recurrence_rule} onPicked={back} />
        </View>
      ) : null}
      {pane === 'repeat' ? (
        <View style={{ gap: space.md }}>
          <BackRow onPress={back} />
          <RepeatPicker
            currentRule={task.recurrence_rule} currentMode={task.recurrence_mode}
            dueAt={previewDue ?? task.due_at} timezone={task.timezone} allDay={minutes === null}
            localTime={minutes === null ? null : localTimeString(minutes)}
            onSelect={applyRepeat} />
        </View>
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
  adjustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
  },
  adjustCenter: { alignItems: 'center', gap: 2 },
  input: { minHeight: 46, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
  timeInput: { minWidth: 112, textAlign: 'center' },
  rows: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: space.sm },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', marginTop: -space.sm },
  hidden: { display: 'none' },
});
