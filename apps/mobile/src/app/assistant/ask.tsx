import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, TextInput, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Chip, Icon, IconButton, safeBack, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { useHabitActions, useHabits } from '@/data/habits';
import { keys } from '@/data/keys';
import { hideTasks, nextDueAfterComplete, nextPosition, unhideTasks, useProjects, useTaskActions, useTasks, withDescendants } from '@/data/tasks';
import { appendChat, askChat } from '@/features/ai/askChat';
import { runAi } from '@/features/ai/client';
import { AiErrorView, AiLoading, AiScreen, KeyGate, Toggle, UsageLine } from '@/features/ai/components';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { PRIORITY_LABEL } from '@/features/ai/labels';
import {
  buildCommandTaskTree,
  collectCommandTaskIds,
  COMMAND_SYSTEM,
  type CommandHabitInput,
  type CommandTaskInput,
  commandUser,
} from '@/features/ai/prompts';
import { type CommandAction, type CommandActionKind, type CommandReply, commandSchema } from '@/features/ai/schemas';
import { nowContext, parseHHMM, parseIsoDate } from '@/features/ai/time';
import { useAiRequest } from '@/features/ai/useAiRequest';
import { DAY_KIND_LABEL, normalizeWeekdays } from '@/features/dayType/model';
import { canFollow, WAKE } from '@/features/habits/chain';
import { sharedNameIds, startDateLabel } from '@/features/habits/display';
import { deleteHabitMeta, getHabitMetaMap, type HabitMeta, type HabitTimeOfDay, setHabitMeta, useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitTimeGroup } from '@/features/habits/layout';
import { weekdayOrder, weekdayShortName, weekdaysLabel } from '@/features/habits/schedule';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useScreenFocused } from '@/features/keyboard';
import { leadLabel } from '@/features/reminders/lead';
import { type ReminderOverrides, setTaskReminder, useReminderOverrides } from '@/features/reminders/overrides';
import { saveHabitReminder } from '@/features/reminders/ReminderChips';
import type { StartOfWeek, TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { completionPlan } from '@/features/tasks/completionPlan';
import { deferDelete } from '@/features/tasks/pendingDeletes';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import type { TaskLink } from '@/features/tasks/taskChain';
import { taskLinks } from '@/features/tasks/taskLinks';
import { parseTimeInput, timeInputText } from '@/features/tasks/timeInput';
import { schedulePatch, useTaskFlow } from '@/features/tasks/useTaskFlow';
import {
  deviceTimeZone,
  dueDate,
  dueMinutes,
  formatDate,
  formatDurationMinutes,
  formatTime,
  instantFor,
  logicalToday,
  Temporal,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Habit, Task, TaskPatch } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

const MAX_CONTEXT_TASKS = 80;

const EXAMPLES: readonly { label: string; prompt: string }[] = [
  { label: '내일 3시 치과 · 30분 전 알람', prompt: '내일 오후 3시에 치과 예약 추가하고 30분 전 알람 맞춰줘' },
  { label: '급한 일 오후 2시로 변경', prompt: '오늘 할 일 중 가장 급한 일 시간을 오후 2시로 바꾸고 15분 전 알람 설정해줘' },
  { label: '매일 아침 8시 습관 추가', prompt: '매일 아침 물 한 잔 마시기 습관 추가하고 오전 8시 알림 맞춰줘' },
];

const KIND_LABEL: Record<CommandActionKind, string> = {
  add_task: '추가',
  update_task: '수정',
  complete_task: '완료',
  delete_task: '삭제',
  add_habit: '습관 추가',
  update_habit: '습관 수정',
  archive_habit: '습관 보관',
  unarchive_habit: '보관 해제',
  delete_habit: '습관 삭제',
  set_habit_reminder: '습관 알림',
};

const TIME_GROUP_LABEL: Record<HabitTimeOfDay, string> = {
  morning: '아침',
  afternoon: '오후',
  evening: '저녁',
  anytime: '언제든',
};

const HABIT_DAYS_LABEL: Record<'all' | 'work' | 'rest', string> = {
  all: '모든 날',
  work: DAY_KIND_LABEL.work,
  rest: DAY_KIND_LABEL.rest,
};

interface DraftAction {
  key: number;
  action: CommandAction;
  include: boolean;
}

interface ActionSummary {
  title: string;
  detail: string | null;
  priority: 1 | 2 | 3 | 4 | null;
  subtasks: string[];
  danger: boolean;
}

function normalizeNameKey(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

function formatClock(hhmm: string, timeFormat: TimeFormat): string {
  const minutes = parseHHMM(hhmm);
  return minutes !== null ? formatTime(minutes, timeFormat) : hhmm;
}

function formatHabitWeekdaysForPrompt(weekdays: readonly number[] | undefined, startOfWeek: StartOfWeek): string | null {
  const normalized = normalizeWeekdays(weekdays);
  if (!normalized) return null;
  const short = weekdaysLabel(normalized, startOfWeek);
  if (normalized.length <= 3 || short === '평일' || short === '주말') return short;
  return weekdayOrder(startOfWeek).filter((day) => normalized.includes(day)).map(weekdayShortName).join('·');
}

function formatTaskReminder(value: number | 'off', prefix: 'lead-first' | 'alarm-first'): string {
  if (value === 'off') return '알람 끔';
  if (value === 0) return prefix === 'lead-first' ? '정시 알람' : '알람 정시';
  const label = leadLabel(value);
  return prefix === 'lead-first' ? `${label} 알람` : `알람 ${label}`;
}

function formatDateTime(dateIso: string | null, minutes: number | null, now: Temporal.PlainDate, timeFormat: TimeFormat): string | null {
  const date = parseIsoDate(dateIso);
  if (!date) return minutes !== null ? formatTime(minutes, timeFormat) : null;
  return formatDate(date, now) + (minutes !== null ? ' ' + formatTime(minutes, timeFormat) : '');
}

function describeScheduleDiff(
  action: CommandAction,
  existing: Task | undefined,
  now: Temporal.PlainDate,
  timeFormat: TimeFormat,
): string | null {
  if (action.date === 'clear') return '일정 삭제';
  if (action.date === null && action.minutes === null) return null;

  const oldDate = existing ? dueDate(existing) : null;
  const oldMinutes = existing ? dueMinutes(existing) : null;
  const nextDate = action.date ? parseIsoDate(action.date) : (oldDate ?? now);
  const nextMinutes = action.minutes === 'clear' ? null : action.minutes !== null ? action.minutes : oldMinutes;

  if (action.minutes === 'clear' && (!action.date || (oldDate && nextDate && oldDate.equals(nextDate)))) {
    return '시간 삭제 (종일)';
  }

  const sameDay = !!(oldDate && nextDate && oldDate.equals(nextDate));
  if (sameDay && oldMinutes !== null && nextMinutes !== null && oldMinutes !== nextMinutes) {
    return `${formatTime(oldMinutes, timeFormat)} → ${formatTime(nextMinutes, timeFormat)}`;
  }

  const nextLabel = nextDate
    ? formatDate(nextDate, now) + (nextMinutes !== null ? ' ' + formatTime(nextMinutes, timeFormat) : '')
    : null;
  if (!nextLabel) return null;

  const oldLabel = oldDate
    ? formatDate(oldDate, now) + (oldMinutes !== null ? ' ' + formatTime(oldMinutes, timeFormat) : '')
    : null;
  return oldLabel && oldLabel !== nextLabel ? `${oldLabel} → ${nextLabel}` : nextLabel;
}

interface DescribeContext {
  taskById: Map<string, Task>;
  habitById: Map<string, Habit>;
  habitMeta: Record<string, HabitMeta>;
  duplicateHabitIds: ReadonlySet<string>;
  overrides: ReminderOverrides;
  now: Temporal.PlainDate;
  timeFormat: TimeFormat;
  startOfWeek: StartOfWeek;
}

function describeAction(action: CommandAction, context: DescribeContext): ActionSummary {
  const { taskById, habitById, habitMeta, duplicateHabitIds, overrides, now, timeFormat, startOfWeek } = context;

  if (action.kind === 'add_task') {
    const parts = [
      formatDateTime(action.date !== 'clear' ? action.date : null, typeof action.minutes === 'number' ? action.minutes : null, now, timeFormat),
      action.reminderMinutes !== null ? formatTaskReminder(action.reminderMinutes, 'lead-first') : null,
      typeof action.durationMinutes === 'number' ? formatDurationMinutes(action.durationMinutes) : null,
      action.list && action.list !== 'inbox' ? `#${action.list}` : null,
    ].filter(Boolean);
    return {
      title: action.title ?? '새 할 일',
      detail: parts.length ? parts.join(' · ') : null,
      priority: action.priority && action.priority < 4 ? action.priority : null,
      subtasks: action.subtasks,
      danger: false,
    };
  }

  if (action.kind === 'update_task') {
    const existing = action.taskId ? taskById.get(action.taskId) : undefined;
    const parts: string[] = [];
    if (action.title && existing && action.title !== existing.title) parts.push(`제목 → ${action.title}`);
    const schedule = describeScheduleDiff(action, existing, now, timeFormat);
    if (schedule) parts.push(schedule);
    if (action.reminderMinutes !== null) parts.push(formatTaskReminder(action.reminderMinutes, 'alarm-first'));
    if (action.durationMinutes === 'clear') parts.push('소요 시간 삭제');
    else if (typeof action.durationMinutes === 'number') parts.push(`소요 ${formatDurationMinutes(action.durationMinutes)}`);
    if (action.priority !== null) parts.push(PRIORITY_LABEL[action.priority]);
    if (action.list === 'inbox') parts.push('미분류');
    else if (action.list) parts.push(`#${action.list}`);
    if (action.notes !== null) parts.push('메모 변경');
    if (action.subtasks.length > 0) parts.push(`하위 작업 ${action.subtasks.length}개 추가`);
    return {
      title: existing?.title ?? action.title ?? '할 일',
      detail: parts.length ? parts.join(' · ') : null,
      priority: null,
      subtasks: action.subtasks,
      danger: false,
    };
  }

  if (action.kind === 'complete_task') {
    const existing = action.taskId ? taskById.get(action.taskId) : undefined;
    return { title: existing?.title ?? '할 일', detail: '완료 처리', priority: null, subtasks: [], danger: false };
  }

  if (action.kind === 'delete_task') {
    const existing = action.taskId ? taskById.get(action.taskId) : undefined;
    return { title: existing?.title ?? '할 일', detail: '목록에서 삭제', priority: null, subtasks: [], danger: true };
  }

  if (action.kind === 'add_habit') {
    const cadence = action.habitCadence === 'weekly' ? `주 ${action.habitTarget ?? 1}회` : `매일 ${action.habitTarget ?? 1}회`;
    const afterLabel = action.habitAfter === WAKE
      ? '기상 후'
      : action.habitAfter && action.habitAfter !== 'none'
        ? `${habitById.get(action.habitAfter)?.name ?? '다른 습관'} 완료 후`
        : null;
    const timeLabel = !afterLabel && action.habitTimeOfDay ? TIME_GROUP_LABEL[action.habitTimeOfDay] : null;
    const daysLabel = action.habitDays === 'work' || action.habitDays === 'rest' ? HABIT_DAYS_LABEL[action.habitDays] : null;
    const weekdaysText = Array.isArray(action.habitWeekdays) ? weekdaysLabel(action.habitWeekdays, startOfWeek) || null : null;
    const minutesText = typeof action.habitMinutes === 'number' ? formatDurationMinutes(action.habitMinutes) : null;
    const reminder = action.habitReminderTime && action.habitReminderTime !== 'off'
      ? `${formatClock(action.habitReminderTime, timeFormat)} 알림`
      : null;
    // Adding one more habit by a name already in use makes two habits; say so before it is applied.
    const titleKey = action.title ? normalizeNameKey(action.title) : '';
    const taken = !!titleKey && [...habitById.values()].some((habit) => !habit.archived_at && normalizeNameKey(habit.name) === titleKey);
    const displayTitle = action.habitEmoji ? `${action.habitEmoji} ${action.title ?? '새 습관'}` : (action.title ?? '새 습관');
    return {
      title: displayTitle,
      detail: [cadence, afterLabel, timeLabel, daysLabel, weekdaysText, minutesText, reminder, taken ? '같은 이름의 습관 있음' : null]
        .filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'update_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const parts: string[] = [];
    if (existing && duplicateHabitIds.has(existing.id)) parts.push(startDateLabel(existing.start_date, now.year));
    if (action.title && (!existing || action.title !== existing.name)) parts.push(`이름 → ${action.title}`);
    if (action.habitAfter === 'none') {
      parts.push('시작 조건 해제');
    } else if (action.habitAfter === WAKE) {
      parts.push('기상 후');
    } else if (action.habitAfter) {
      parts.push(`${habitById.get(action.habitAfter)?.name ?? '다른 습관'} 완료 후`);
    }
    if (action.habitTimeOfDay && (!action.habitAfter || action.habitAfter === 'none')) {
      parts.push(TIME_GROUP_LABEL[action.habitTimeOfDay]);
    }
    if (action.habitDays) parts.push(HABIT_DAYS_LABEL[action.habitDays]);
    if (action.habitWeekdays === 'clear') {
      parts.push('모든 요일');
    } else if (Array.isArray(action.habitWeekdays)) {
      const label = weekdaysLabel(action.habitWeekdays, startOfWeek);
      if (label) parts.push(label);
    }
    if (action.habitMinutes === 'clear') parts.push('소요 시간 삭제');
    else if (typeof action.habitMinutes === 'number') parts.push(formatDurationMinutes(action.habitMinutes));
    if (action.habitEmoji) parts.push(`아이콘 ${action.habitEmoji}`);
    if (action.habitReminderTime === 'off') parts.push('알림 끔');
    else if (action.habitReminderTime) parts.push(`${formatClock(action.habitReminderTime, timeFormat)} 알림`);
    return {
      title: existing?.name ?? action.title ?? '습관',
      detail: parts.length ? parts.join(' · ') : null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'archive_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const started = existing && duplicateHabitIds.has(existing.id) ? startDateLabel(existing.start_date, now.year) : null;
    return {
      title: existing?.name ?? '습관',
      detail: [started, '보관함으로 이동 · 기록 유지'].filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'unarchive_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const started = existing && duplicateHabitIds.has(existing.id) ? startDateLabel(existing.start_date, now.year) : null;
    return {
      title: existing?.name ?? '습관',
      detail: [started, '보관 해제 · 다시 활성화'].filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'delete_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const cadence = existing
      ? (existing.cadence === 'weekly' ? `주 ${existing.target_count}회` : `매일 ${existing.target_count}회`)
      : null;
    const started = existing && duplicateHabitIds.has(existing.id) ? startDateLabel(existing.start_date, now.year) : null;
    const followerCount = existing
      ? [...habitById.keys()].filter((id) => id !== existing.id && habitMeta[id]?.after === existing.id).length
      : 0;
    const followers = followerCount > 0 ? `연결된 습관 ${followerCount}개는 앞 순서로 이어짐` : null;
    return {
      title: existing?.name ?? '습관',
      detail: [cadence, started, followers, '기록 모두 삭제 · 되돌릴 수 없음'].filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: true,
    };
  }

  const existing = action.habitId ? habitById.get(action.habitId) : undefined;
  const previous = existing ? overrides.habits[existing.id] : undefined;
  const started = existing && duplicateHabitIds.has(existing.id) ? startDateLabel(existing.start_date, now.year) : null;
  let reminderDetail: string | null = null;
  if (action.habitReminderTime === 'off') {
    reminderDetail = '알림 끔';
  } else if (action.habitReminderTime) {
    const nextLabel = formatClock(action.habitReminderTime, timeFormat);
    reminderDetail = previous && previous !== action.habitReminderTime
      ? `${formatClock(previous, timeFormat)} → ${nextLabel}`
      : `${nextLabel} 알림`;
  }
  const detail = [started, reminderDetail].filter(Boolean).join(' · ') || null;
  return { title: existing?.name ?? '습관', detail, priority: null, subtasks: [], danger: false };
}

function formatMessageTime(
  at: number,
  zone: string,
  now: Temporal.PlainDate,
  timeFormat: TimeFormat,
  dayStartHour: number,
): string {
  try {
    const instant = Temporal.Instant.fromEpochMilliseconds(Math.round(at));
    const zoned = instant.toZonedDateTimeISO(zone);
    const logical = logicalToday(zone, dayStartHour, instant);
    const clock = formatTime(zoned.hour * 60 + zoned.minute, timeFormat);
    return logical.equals(now) ? clock : `${formatDate(logical, now)} ${clock}`;
  } catch {
    return '';
  }
}

function InlineAddTaskEditor({
  action,
  now,
  listNames,
  onChange,
  onDone,
}: {
  action: CommandAction;
  now: Temporal.PlainDate;
  listNames: string[];
  onChange: (next: CommandAction) => void;
  onDone: () => void;
}) {
  const { colors } = useTheme();
  const [timeText, setTimeText] = useState(typeof action.minutes === 'number' ? timeInputText(action.minutes) : '');
  const titleText = action.title ?? '';
  const titleEmpty = !titleText.trim();
  const parsedTime = timeText.trim() ? parseTimeInput(timeText) : null;
  const timeBad = !!timeText.trim() && parsedTime === null;

  const currentDate = action.date && action.date !== 'clear' ? action.date : null;
  const quickDays = [0, 1, 2].map((offset) => now.add({ days: offset }));
  const customDate = currentDate && !quickDays.some((day) => day.toString() === currentDate) ? parseIsoDate(currentDate) : null;
  const currentList = action.list && action.list !== 'inbox' ? action.list : null;

  const handleTimeChange = (value: string) => {
    setTimeText(value);
    const trimmed = value.trim();
    if (!trimmed) {
      onChange({ ...action, minutes: null });
      return;
    }
    const parsed = parseTimeInput(trimmed);
    if (parsed !== null) {
      onChange({
        ...action,
        minutes: parsed,
        date: currentDate ?? now.toString(),
      });
    }
  };

  const updateSubtask = (index: number, value: string) => {
    const next = action.subtasks.slice();
    next[index] = value;
    onChange({ ...action, subtasks: next });
  };

  const removeSubtask = (index: number) => {
    onChange({ ...action, subtasks: action.subtasks.filter((_, idx) => idx !== index) });
  };

  const addSubtask = () => {
    onChange({ ...action, subtasks: [...action.subtasks, ''] });
  };

  return (
    <View style={[styles.inlineEditor, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
      <View style={styles.inlineField}>
        <Txt variant="caption" tone="muted">제목</Txt>
        <TextInput
          value={titleText}
          onChangeText={(value) => onChange({ ...action, title: value })}
          accessibilityLabel="할 일 제목"
          placeholder="할 일 제목"
          placeholderTextColor={colors.textFaint}
          style={[
            styles.inlineInput,
            { backgroundColor: colors.surface, color: colors.text, borderColor: titleEmpty ? colors.danger : colors.border, fontFamily },
          ]} />
        {titleEmpty ? <Txt variant="caption" tone="danger">제목을 입력해 주세요.</Txt> : null}
      </View>

      <View style={styles.inlineField}>
        <Txt variant="caption" tone="muted">날짜</Txt>
        <View style={styles.inlineChips}>
          <Chip
            label="날짜 없음"
            selected={!currentDate}
            onPress={() => {
              setTimeText('');
              onChange({ ...action, date: null, minutes: null });
            }} />
          {customDate ? <Chip label={formatDate(customDate, now)} selected onPress={() => {}} /> : null}
          {quickDays.map((day) => (
            <Chip
              key={day.toString()}
              label={formatDate(day, now)}
              selected={currentDate === day.toString()}
              onPress={() => onChange({ ...action, date: day.toString() })} />
          ))}
        </View>
      </View>

      <View style={styles.inlineField}>
        <Txt variant="caption" tone="muted">시간</Txt>
        <TextInput
          value={timeText}
          onChangeText={handleTimeChange}
          accessibilityLabel="할 일 시간"
          placeholder="예: 19:00, 오후 7시 (비워 두면 종일)"
          placeholderTextColor={colors.textFaint}
          keyboardType="numbers-and-punctuation"
          style={[
            styles.inlineInput,
            { backgroundColor: colors.surface, color: colors.text, borderColor: timeBad ? colors.danger : colors.border, fontFamily },
          ]} />
        {timeBad ? <Txt variant="caption" tone="danger">시간 형식이 올바르지 않습니다. 19:00처럼 입력해 주세요.</Txt> : null}
      </View>

      <View style={styles.inlineField}>
        <Txt variant="caption" tone="muted">우선순위</Txt>
        <PriorityPicker
          value={action.priority ?? 4}
          onChange={(next) => {
            haptic.tap();
            onChange({ ...action, priority: next });
          }} />
      </View>

      {listNames.length > 0 ? (
        <View style={styles.inlineField}>
          <Txt variant="caption" tone="muted">목록</Txt>
          <View style={styles.inlineChips}>
            <Chip label="미분류" selected={!currentList} onPress={() => onChange({ ...action, list: null })} />
            {listNames.map((name) => (
              <Chip key={name} label={name} selected={currentList === name} onPress={() => onChange({ ...action, list: name })} />
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.inlineField}>
        <View style={styles.inlineSubHeader}>
          <Txt variant="caption" tone="muted">하위 작업</Txt>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="하위 작업 추가"
            hitSlop={6}
            onPress={addSubtask}
            style={({ pressed }) => [styles.inlineAddSub, pressed && { opacity: 0.7 }]}>
            <Icon name="plus" size={13} color={colors.accentText} />
            <Txt variant="caption" tone="accent">추가</Txt>
          </Pressable>
        </View>
        {action.subtasks.map((sub, idx) => (
          <View key={idx} style={styles.inlineSubRow}>
            <TextInput
              value={sub}
              onChangeText={(value) => updateSubtask(idx, value)}
              accessibilityLabel={`하위 작업 ${idx + 1}`}
              placeholder="하위 작업 제목"
              placeholderTextColor={colors.textFaint}
              style={[
                styles.inlineInput,
                styles.inlineSubInput,
                { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border, fontFamily },
              ]} />
            <IconButton name="x" size={16} label={`하위 작업 ${idx + 1} 삭제`} color={colors.textFaint} onPress={() => removeSubtask(idx)} />
          </View>
        ))}
      </View>

      <View style={styles.inlineFooter}>
        <Button label="편집 닫기" kind="ghost" onPress={onDone} />
      </View>
    </View>
  );
}

function ActionPreviewRow({
  draft,
  summary,
  now,
  listNames,
  onToggle,
  onChangeAction,
}: {
  draft: DraftAction;
  summary: ActionSummary;
  now: Temporal.PlainDate;
  listNames: string[];
  onToggle: () => void;
  onChangeAction?: (next: CommandAction) => void;
}) {
  const { colors } = useTheme();
  const [editing, setEditing] = useState(false);
  const tagTextColor = summary.danger ? colors.danger : colors.textMuted;
  const editable = draft.action.kind === 'add_task' && !!onChangeAction;

  return (
    <View style={[styles.rowWrap, { borderBottomColor: colors.border, opacity: draft.include ? 1 : 0.55 }]}>
      <View style={styles.row}>
        <Toggle on={draft.include} onPress={onToggle} label={`${summary.title} 선택`} />
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: draft.include }}
          accessibilityLabel={`${KIND_LABEL[draft.action.kind]} ${summary.title}`}
          onPress={onToggle}
          style={{ flex: 1, gap: 4 }}>
          <View style={styles.rowTitleLine}>
            <View style={[styles.tag, { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="caption" style={{ color: tagTextColor, fontWeight: '600' }}>
                {KIND_LABEL[draft.action.kind]}
              </Txt>
            </View>
            <Txt variant="bodyStrong" style={{ flex: 1 }} numberOfLines={2}>
              {summary.title}
            </Txt>
          </View>
          {summary.priority || summary.detail ? (
            <View style={styles.metaLine}>
              {summary.priority ? (
                <View style={styles.priorityMeta}>
                  <PriorityMark priority={summary.priority} trailingSpace={false} style={type.caption} />
                  <Txt variant="caption" tone="muted">{PRIORITY_LABEL[summary.priority]}</Txt>
                </View>
              ) : null}
              {summary.detail ? (
                <Txt variant="caption" tone={summary.danger ? 'danger' : 'muted'}>
                  {summary.detail}
                </Txt>
              ) : null}
            </View>
          ) : null}
          {!editing ? summary.subtasks.filter((sub) => sub.trim()).map((sub, idx) => (
            <View key={`${sub}-${idx}`} style={styles.sub}>
              <View style={[styles.subDot, { borderColor: colors.textFaint }]} />
              <Txt variant="small" tone="muted" style={{ flex: 1 }}>{sub}</Txt>
            </View>
          )) : null}
        </Pressable>
        {editable ? (
          <IconButton
            name={editing ? 'chevron-up' : 'edit-2'}
            size={16}
            label={editing ? `${summary.title} 편집 닫기` : `${summary.title} 고치기`}
            color={editing ? colors.accentText : colors.textFaint}
            onPress={() => {
              haptic.tap();
              setEditing((open) => !open);
            }} />
        ) : null}
      </View>
      {editing && editable ? (
        <InlineAddTaskEditor
          action={draft.action}
          now={now}
          listNames={listNames}
          onChange={onChangeAction}
          onDone={() => setEditing(false)} />
      ) : null}
    </View>
  );
}

/** 자유 부탁: natural-language command center for tasks, reminders, and habits with preview before applying. */
export default function AskAssistant() {
  const { colors } = useTheme();
  const isFocused = useScreenFocused();
  const zone = deviceTimeZone();
  const { timeFormat, startOfWeek, dayStartHour } = usePersonalPrefs();
  const now = logicalToday(zone, dayStartHour);
  const { data: projects, isPending: projectsPending } = useProjects();
  const { data: openTasks, isPending: tasksPending } = useTasks();
  const { data: allHabits, isPending: habitsPending } = useHabits();
  const habitMeta = useHabitMetaMap();
  const overrides = useReminderOverrides();
  const taskActions = useTaskActions();
  const taskFlow = useTaskFlow();
  const habitActions = useHabitActions();
  const { ready: keyReady, hasKey } = useAiKeyStatus();
  const request = useAiRequest<CommandReply>();

  const { q, text: carried } = useLocalSearchParams<{ q?: string; text?: string }>();
  const initialQuery = typeof q === 'string' && q.trim() ? q.trim() : '';
  const carriedText = typeof carried === 'string' ? carried : '';
  const [promptText, setPromptText] = useState(initialQuery || carriedText);
  const history = askChat.useValue();
  const [visibleCount, setVisibleCount] = useState(40);
  const [pending, setPending] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const followEnd = useRef(true);
  const busy = useRef(false);
  const conversationGenRef = useRef(0);
  const lastSubmitRef = useRef<{ text: string; previewOnly: boolean } | null>(null);
  const appliedActions = useRef(new WeakSet<CommandAction>());
  const [drafts, setDrafts] = useState<DraftAction[] | null>(null);

  const sortedProjects = useMemo(
    () => (projects ?? []).slice().sort((a, b) => a.position - b.position),
    [projects],
  );
  const listNames = useMemo(() => sortedProjects.map((project) => project.name), [sortedProjects]);
  const projectById = useMemo(() => new Map(sortedProjects.map((project) => [project.id, project.name])), [sortedProjects]);
  const projectByName = useMemo(() => new Map(sortedProjects.map((project) => [project.name, project.id])), [sortedProjects]);

  const activeTasks = useMemo(() => (openTasks ?? []).filter((task) => !task.completed_at), [openTasks]);
  const taskById = useMemo(() => new Map(activeTasks.map((task) => [task.id, task])), [activeTasks]);

  const habits = useMemo(() => allHabits ?? [], [allHabits]);
  const habitById = useMemo(() => new Map(habits.map((habit) => [habit.id, habit])), [habits]);
  const knownHabitIds = useMemo(() => new Set(habits.map((habit) => habit.id)), [habits]);
  const duplicateHabitIds = useMemo(() => sharedNameIds(habits), [habits]);

  const contextTasks = useMemo<CommandTaskInput[]>(() => buildCommandTaskTree(
    activeTasks,
    (task) => ({
      id: task.id,
      title: task.title,
      dueDate: dueDate(task)?.toString() ?? null,
      dueMinutes: dueMinutes(task),
      durationMinutes: task.duration_minutes,
      priority: task.priority,
      list: task.project_id ? projectById.get(task.project_id) ?? null : null,
      reminder: overrides.tasks[task.id] ?? null,
    }),
    MAX_CONTEXT_TASKS,
  ), [activeTasks, projectById, overrides.tasks]);

  const contextHabits = useMemo<CommandHabitInput[]>(() => habits.map((habit) => {
    const meta = habitMeta[habit.id];
    const timeGroup = habitTimeGroup(habit.id, (id) => habitMeta[id], knownHabitIds);
    const after = meta?.after;
    const afterName = after === WAKE
      ? '기상 후'
      : after
        ? habitById.get(after)?.name ?? null
        : null;
    return {
      id: habit.id,
      name: habit.name,
      cadence: habit.cadence,
      target: habit.target_count,
      reminderTime: overrides.habits[habit.id] ?? null,
      startDate: habit.start_date,
      timeOfDay: timeGroup,
      afterName,
      days: meta?.days ?? null,
      weekdays: formatHabitWeekdaysForPrompt(meta?.weekdays, startOfWeek),
      minutes: meta?.minutes ?? null,
      archived: !!habit.archived_at,
    };
  }), [habits, habitMeta, knownHabitIds, habitById, startOfWeek, overrides.habits]);

  const chosen = drafts?.filter((draft) => draft.include) ?? [];
  const { state } = request;

  const hasDuplicateAddHabit = (actions: CommandAction[]): boolean => {
    const activeNames = new Set(
      habits.filter((habit) => !habit.archived_at).map((habit) => normalizeNameKey(habit.name)),
    );
    const addingNames = new Set<string>();
    for (const action of actions) {
      if (action.kind !== 'add_habit' || !action.title) continue;
      const key = normalizeNameKey(action.title);
      if (activeNames.has(key) || addingNames.has(key)) return true;
      addingNames.add(key);
    }
    return false;
  };

  const apply = (actions: CommandAction[], autoChat?: { userText: string; assistantReply: string }) => {
    if (!actions.length) {
      setDrafts(null);
      if (autoChat) appendChat({ role: 'user', text: autoChat.userText }, { role: 'assistant', text: autoChat.assistantReply });
      return;
    }
    const todayNow = logicalToday(zone, dayStartHour);
    const eligible = actions.filter((action) => !appliedActions.current.has(action));
    const singleFlowAction = eligible.length === 1
      && (eligible[0].kind === 'complete_task' || eligible[0].kind === 'delete_task');
    const applied: string[] = [];
    const appliedKinds: CommandActionKind[] = [];
    const placed = new Map<string, number>();
    const undoSteps: (() => void)[] = [];
    const dismissSteps: (() => void)[] = [];
    const completedInBatch = new Set<string>();
    const deletedInBatch = new Set<string>();
    let appliedCount = 0;
    let allUndoable = true;
    let hadHabitDelete = false;
    let flowHandledToast = false;

    for (const action of eligible) {
      const countBefore = appliedCount;
      const liveMeta = getHabitMetaMap();
      const summary = describeAction(action, {
        taskById, habitById, habitMeta: liveMeta, duplicateHabitIds, overrides, now: todayNow, timeFormat, startOfWeek,
      });

      if (action.kind === 'add_task') {
        const cleanTitle = action.title?.trim();
        if (!cleanTitle) continue;
        const cleanSubtasks = action.subtasks.map((sub) => sub.trim()).filter(Boolean);
        const projectId = action.list && action.list !== 'inbox' ? projectByName.get(action.list) ?? null : null;
        const slot = projectId ?? '';
        const base = placed.get(slot)
          ?? nextPosition(activeTasks.filter((task) => !task.parent_task_id && (task.project_id ?? '') === slot));
        placed.set(slot, base + 1024);
        const date = action.date && action.date !== 'clear' ? parseIsoDate(action.date) : null;
        const minutes = typeof action.minutes === 'number' ? action.minutes : null;
        const parentId = taskActions.create({
          input: {
            title: cleanTitle,
            priority: action.priority ?? 4,
            timezone: zone,
            position: base,
            ...(projectId ? { project_id: projectId } : {}),
            ...(date ? { due_at: instantFor(date, minutes, zone), all_day: minutes === null } : {}),
            ...(typeof action.durationMinutes === 'number' ? { duration_minutes: action.durationMinutes } : {}),
            ...(action.notes ? { notes: action.notes } : {}),
          },
        });
        cleanSubtasks.forEach((subTitle, index) => {
          taskActions.create({
            input: { title: subTitle, priority: 4, timezone: zone, position: (index + 1) * 1024, parent_task_id: parentId },
          });
        });
        if (action.reminderMinutes !== null) setTaskReminder(parentId, action.reminderMinutes);
        undoSteps.push(() => {
          taskActions.remove(parentId);
          setTaskReminder(parentId, null);
        });
        appliedCount += 1;
      } else if (action.kind === 'update_task' && action.taskId) {
        const existing = taskById.get(action.taskId);
        if (!existing) continue;

        const patch: TaskPatch = {};
        const revert: TaskPatch = {};
        if (action.title !== null) {
          patch.title = action.title;
          revert.title = existing.title;
        }
        if (action.date === 'clear') {
          Object.assign(patch, schedulePatch(existing, null));
          Object.assign(revert, {
            due_at: existing.due_at,
            all_day: existing.all_day,
            recurrence_rule: existing.recurrence_rule,
            recurrence_mode: existing.recurrence_mode,
            recurrence_local_time: existing.recurrence_local_time,
          });
        } else if (action.date !== null || action.minutes !== null) {
          const targetDate = action.date ? parseIsoDate(action.date) : (dueDate(existing) ?? todayNow);
          const targetMinutes = action.minutes === 'clear'
            ? null
            : action.minutes !== null ? action.minutes : dueMinutes(existing);
          if (targetDate) {
            Object.assign(patch, schedulePatch(existing, targetDate, targetMinutes));
            Object.assign(revert, {
              due_at: existing.due_at,
              all_day: existing.all_day,
              recurrence_rule: existing.recurrence_rule,
              recurrence_mode: existing.recurrence_mode,
              recurrence_local_time: existing.recurrence_local_time,
            });
          }
        }
        if (action.durationMinutes === 'clear') {
          patch.duration_minutes = null;
          revert.duration_minutes = existing.duration_minutes;
        } else if (typeof action.durationMinutes === 'number') {
          patch.duration_minutes = action.durationMinutes;
          revert.duration_minutes = existing.duration_minutes;
        }
        if (action.priority !== null) {
          patch.priority = action.priority;
          revert.priority = existing.priority;
        }
        if (action.list === 'inbox') {
          patch.project_id = null;
          patch.section_id = null;
          revert.project_id = existing.project_id;
          revert.section_id = existing.section_id;
        } else if (action.list !== null) {
          const pid = projectByName.get(action.list);
          if (pid !== undefined) {
            patch.project_id = pid;
            patch.section_id = null;
            revert.project_id = existing.project_id;
            revert.section_id = existing.section_id;
          }
        }
        if (action.notes !== null) {
          patch.notes = action.notes;
          revert.notes = existing.notes;
        }

        const localUndo: (() => void)[] = [];
        if (Object.keys(patch).length > 0) {
          taskActions.update(existing.id, patch);
          localUndo.push(() => taskActions.update(existing.id, revert));
        }
        if (action.subtasks.length > 0) {
          const base = nextPosition(activeTasks.filter((task) => task.parent_task_id === existing.id));
          action.subtasks.forEach((subTitle, index) => {
            const subId = taskActions.create({
              input: {
                title: subTitle,
                priority: 4,
                timezone: zone,
                position: base + index * 1024,
                parent_task_id: existing.id,
              },
            });
            localUndo.push(() => taskActions.remove(subId));
          });
        }
        if (action.reminderMinutes !== null) {
          const prevReminder = overrides.tasks[existing.id] ?? null;
          setTaskReminder(existing.id, action.reminderMinutes);
          localUndo.push(() => setTaskReminder(existing.id, prevReminder));
        }
        if (localUndo.length > 0) {
          undoSteps.push(() => localUndo.forEach((step) => step()));
          appliedCount += 1;
        }
      } else if (action.kind === 'complete_task' && action.taskId) {
        const existing = taskById.get(action.taskId);
        if (!existing || completedInBatch.has(existing.id)) continue;
        if (singleFlowAction) {
          const appliedLine = [KIND_LABEL[action.kind], summary.title, summary.detail].filter(Boolean).join(' · ');
          taskFlow.complete(existing, {
            onUndo: () => appendChat({ role: 'assistant', text: '실행을 취소했어요.\n' + appliedLine }),
          });
          completedInBatch.add(existing.id);
          flowHandledToast = true;
          appliedCount += 1;
        } else {
          const openSnapshot = queryClient.getQueryData<Task[]>(keys.tasks) ?? activeTasks;
          const completedSnapshot = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
          const plan = completionPlan([existing], openSnapshot, completedSnapshot);
          const toComplete = plan.complete.filter((item) => !completedInBatch.has(item.id));
          if (!toComplete.length) continue;
          const nextById = new Map(toComplete.map((item) => [item.id, nextDueAfterComplete(item)]));
          for (const item of toComplete) {
            completedInBatch.add(item.id);
            taskActions.complete(item);
          }
          for (const child of plan.reopen) taskActions.reopen(child);
          undoSteps.push(() => {
            for (const item of toComplete) taskFlow.uncomplete(item, item.due_at, nextById.get(item.id));
            for (const child of plan.reopen) taskActions.complete(child);
          });
          appliedCount += 1;
        }
      } else if (action.kind === 'delete_task' && action.taskId) {
        const existing = taskById.get(action.taskId);
        if (!existing || deletedInBatch.has(existing.id)) continue;
        if (singleFlowAction) {
          taskFlow.remove(existing);
          deletedInBatch.add(existing.id);
          flowHandledToast = true;
          appliedCount += 1;
        } else {
          const openSnapshot = queryClient.getQueryData<Task[]>(keys.tasks) ?? activeTasks;
          const ids = [...withDescendants(openSnapshot, existing.id)].filter((id) => !deletedInBatch.has(id));
          if (!ids.length) continue;
          ids.forEach((id) => deletedInBatch.add(id));
          const deletedSet = new Set(ids);
          hideTasks(ids);
          const pendingDelete = deferDelete([existing.id], taskActions.remove);
          undoSteps.push(() => {
            pendingDelete.undo();
            unhideTasks(ids);
          });
          dismissSteps.push(() => {
            pendingDelete.commit();
            taskLinks.set((previous) => {
              let changed = false;
              const next: Record<string, TaskLink> = {};
              for (const [ownerId, link] of Object.entries(previous)) {
                if (deletedSet.has(ownerId) || (link.kind === 'task' && deletedSet.has(link.id))) {
                  changed = true;
                  continue;
                }
                next[ownerId] = link;
              }
              return changed ? next : previous;
            });
            for (const id of ids) setTaskReminder(id, null);
          });
          appliedCount += 1;
        }
      } else if (action.kind === 'add_habit' && action.title) {
        const cadence = action.habitCadence ?? 'daily';
        const maxTarget = cadence === 'weekly' ? 7 : 20;
        const target = Math.max(1, Math.min(maxTarget, action.habitTarget ?? 1));
        const habitId = habitActions.create({
          name: action.title,
          cadence,
          target_count: target,
          timezone: zone,
        });
        const metaPatch: Partial<HabitMeta> = {};
        if (action.habitAfter === WAKE) {
          metaPatch.after = WAKE;
          metaPatch.timeOfDay = 'morning';
        } else if (action.habitAfter && action.habitAfter !== 'none' && habitById.has(action.habitAfter)) {
          metaPatch.after = action.habitAfter;
          metaPatch.timeOfDay = habitTimeGroup(action.habitAfter, (id) => liveMeta[id], knownHabitIds);
        } else if (action.habitTimeOfDay) {
          metaPatch.timeOfDay = action.habitTimeOfDay;
        }
        if (action.habitDays === 'work' || action.habitDays === 'rest') metaPatch.days = action.habitDays;
        if (Array.isArray(action.habitWeekdays)) {
          const normalized = normalizeWeekdays(action.habitWeekdays);
          if (normalized) metaPatch.weekdays = normalized;
        }
        if (typeof action.habitMinutes === 'number') metaPatch.minutes = action.habitMinutes;
        if (action.habitEmoji) metaPatch.emoji = action.habitEmoji;
        if (Object.keys(metaPatch).length > 0) setHabitMeta(habitId, metaPatch);
        if (action.habitReminderTime && action.habitReminderTime !== 'off') {
          saveHabitReminder(habitId, action.habitReminderTime);
        }
        undoSteps.push(() => {
          habitActions.remove(habitId);
          deleteHabitMeta(habitId);
          saveHabitReminder(habitId, null);
        });
        appliedCount += 1;
      } else if (action.kind === 'update_habit' && action.habitId) {
        const existing = habitById.get(action.habitId);
        if (!existing) continue;
        const prevName = existing.name;
        const prevMeta: HabitMeta | undefined = liveMeta[existing.id] ? { ...liveMeta[existing.id] } : undefined;
        const prevReminder = overrides.habits[existing.id] ?? null;
        const localUndo: (() => void)[] = [];

        if (action.title !== null && action.title !== existing.name) {
          habitActions.rename(existing.id, action.title);
          localUndo.push(() => habitActions.rename(existing.id, prevName));
        }

        const metaPatch: Partial<HabitMeta> = {};
        let hasMetaChange = false;
        if (action.habitAfter === 'none') {
          metaPatch.after = undefined;
          if (action.habitTimeOfDay) metaPatch.timeOfDay = action.habitTimeOfDay;
          hasMetaChange = true;
        } else if (action.habitAfter === WAKE) {
          metaPatch.after = WAKE;
          metaPatch.timeOfDay = 'morning';
          hasMetaChange = true;
        } else if (action.habitAfter !== null) {
          if (habitById.has(action.habitAfter) && canFollow(existing.id, action.habitAfter, liveMeta)) {
            metaPatch.after = action.habitAfter;
            metaPatch.timeOfDay = habitTimeGroup(action.habitAfter, (id) => liveMeta[id], knownHabitIds);
            hasMetaChange = true;
          }
        } else if (action.habitTimeOfDay !== null) {
          metaPatch.timeOfDay = action.habitTimeOfDay;
          if (prevMeta?.after) metaPatch.after = undefined;
          hasMetaChange = true;
        }

        if (action.habitDays === 'all') {
          metaPatch.days = undefined;
          hasMetaChange = true;
        } else if (action.habitDays === 'work' || action.habitDays === 'rest') {
          metaPatch.days = action.habitDays;
          hasMetaChange = true;
        }

        if (action.habitWeekdays === 'clear') {
          metaPatch.weekdays = undefined;
          hasMetaChange = true;
        } else if (Array.isArray(action.habitWeekdays)) {
          metaPatch.weekdays = normalizeWeekdays(action.habitWeekdays);
          hasMetaChange = true;
        }

        if (action.habitMinutes === 'clear') {
          metaPatch.minutes = undefined;
          hasMetaChange = true;
        } else if (typeof action.habitMinutes === 'number') {
          metaPatch.minutes = action.habitMinutes;
          hasMetaChange = true;
        }

        if (action.habitEmoji !== null) {
          metaPatch.emoji = action.habitEmoji;
          hasMetaChange = true;
        }

        if (hasMetaChange) {
          const revertPatch: Partial<HabitMeta> = {};
          for (const key of Object.keys(metaPatch) as (keyof HabitMeta)[]) {
            (revertPatch as Record<string, unknown>)[key] = prevMeta?.[key];
          }
          setHabitMeta(existing.id, metaPatch);
          localUndo.push(() => {
            if (prevMeta) setHabitMeta(existing.id, revertPatch);
            else deleteHabitMeta(existing.id);
          });
        }

        if (action.habitReminderTime !== null) {
          saveHabitReminder(existing.id, action.habitReminderTime === 'off' ? null : action.habitReminderTime);
          localUndo.push(() => saveHabitReminder(existing.id, prevReminder));
        }

        if (localUndo.length > 0) {
          undoSteps.push(() => localUndo.forEach((step) => step()));
          appliedCount += 1;
        }
      } else if (action.kind === 'archive_habit' && action.habitId) {
        const existing = habitById.get(action.habitId);
        if (!existing || existing.archived_at) continue;
        habitActions.archive(existing.id);
        undoSteps.push(() => habitActions.unarchive(existing.id));
        appliedCount += 1;
      } else if (action.kind === 'unarchive_habit' && action.habitId) {
        const existing = habitById.get(action.habitId);
        if (!existing || !existing.archived_at) continue;
        habitActions.unarchive(existing.id);
        undoSteps.push(() => habitActions.archive(existing.id));
        appliedCount += 1;
      } else if (action.kind === 'delete_habit' && action.habitId) {
        const existing = habitById.get(action.habitId);
        if (!existing) continue;
        habitActions.remove(existing.id);
        allUndoable = false;
        hadHabitDelete = true;
        appliedCount += 1;
      } else if (action.kind === 'set_habit_reminder' && action.habitId && action.habitReminderTime) {
        const existing = habitById.get(action.habitId);
        if (!existing) continue;
        const prevTime = overrides.habits[existing.id] ?? null;
        saveHabitReminder(existing.id, action.habitReminderTime === 'off' ? null : action.habitReminderTime);
        undoSteps.push(() => saveHabitReminder(existing.id, prevTime));
        appliedCount += 1;
      }
      if (appliedCount > countBefore) {
        appliedActions.current.add(action);
        appliedKinds.push(action.kind);
        applied.push([KIND_LABEL[action.kind], summary.title, summary.detail].filter(Boolean).join(' · '));
      }
    }

    if (appliedCount === 0) {
      setDrafts(null);
      if (autoChat) {
        appendChat({ role: 'user', text: autoChat.userText }, { role: 'assistant', text: autoChat.assistantReply });
      } else {
        showToast('적용할 수 있는 항목이 없습니다.');
      }
      return;
    }

    if (hadHabitDelete) haptic.warning();
    else haptic.success();
    setDrafts(null);

    if (autoChat) {
      appendChat(
        { role: 'user', text: autoChat.userText },
        { role: 'assistant', text: `${autoChat.assistantReply}\n\n반영했어요.\n${applied.join('\n')}` },
      );
    } else {
      appendChat({ role: 'assistant', text: '반영했어요.\n' + applied.join('\n') });
    }

    if (flowHandledToast) return;

    const onlyDeletes = appliedKinds.every((kind) => kind === 'delete_habit' || kind === 'delete_task');
    const toastMessage = onlyDeletes ? `${appliedCount}개 삭제했습니다.` : `${appliedCount}개 반영했습니다.`;
    if (allUndoable && undoSteps.length > 0) {
      showToast(toastMessage, {
        actionLabel: '실행 취소',
        onAction: () => {
          undoSteps.forEach((step) => step());
          appendChat({ role: 'assistant', text: '실행을 취소했어요.\n' + applied.join('\n') });
        },
        ...(dismissSteps.length > 0 ? { onDismiss: () => dismissSteps.forEach((step) => step()) } : {}),
      });
    } else {
      dismissSteps.forEach((step) => step());
      showToast(toastMessage);
    }
  };

  const submit = async (override?: string, previewOnly = false) => {
    const text = (override ?? promptText).trim();
    if (!text || busy.current) return;
    const gen = ++conversationGenRef.current;
    busy.current = true;
    followEnd.current = true;
    lastSubmitRef.current = { text, previewOnly };
    setDrafts(null);
    setPending(text);
    setPromptText('');
    const currentInstant = Temporal.Now.instant();
    const currentToday = logicalToday(zone, dayStartHour, currentInstant);
    const result = await request.run((signal) => runAi({
      feature: 'ask',
      system: COMMAND_SYSTEM,
      user: commandUser(text, nowContext(currentInstant, zone, dayStartHour), {
        listNames,
        tasks: contextTasks,
        habits: contextHabits,
        history,
      }),
      schema: commandSchema({
        listNames,
        taskIds: collectCommandTaskIds(contextTasks),
        habitIds: contextHabits.map((habit) => habit.id),
        today: currentToday,
      }),
      effort: 'medium',
      signal,
    }));
    if (conversationGenRef.current !== gen) return;
    busy.current = false;
    setPending('');
    if (!result) {
      setPromptText(text);
      return;
    }
    const actions = result.data.actions;
    const autoAdd = !previewOnly && result.data.autoAdd === true && !hasDuplicateAddHabit(actions);
    if (autoAdd) {
      apply(actions, { userText: text, assistantReply: result.data.reply });
    } else {
      const liveMeta = getHabitMetaMap();
      const summaries = actions.map((action) => {
        const summary = describeAction(action, {
          taskById, habitById, habitMeta: liveMeta, duplicateHabitIds, overrides, now: currentToday, timeFormat, startOfWeek,
        });
        return [summary.title, summary.detail].filter(Boolean).join(' · ');
      });
      appendChat(
        { role: 'user', text },
        {
          role: 'assistant',
          text: result.data.reply + (actions.length ? '\n적용 전 제안\n' + summaries.join('\n') : ''),
        },
      );
      setDrafts(actions.length ? actions.map((action, key) => ({ action, key, include: true })) : null);
    }
  };

  useEffect(() => () => {
    conversationGenRef.current += 1;
  }, []);

  const lastCarriedRef = useRef(carriedText);
  useEffect(() => {
    if (carriedText === lastCarriedRef.current) return;
    if (!carriedText) {
      lastCarriedRef.current = carriedText;
      return;
    }
    const timer = setTimeout(() => {
      lastCarriedRef.current = carriedText;
      conversationGenRef.current += 1;
      request.cancel();
      busy.current = false;
      setPending('');
      setDrafts(null);
      setPromptText(carriedText);
    }, 0);
    return () => clearTimeout(timer);
  }, [carriedText, request]);

  const lastSubmittedQueryRef = useRef('');
  useEffect(() => {
    if (!initialQuery || initialQuery === lastSubmittedQueryRef.current) return;
    if (!keyReady || !hasKey || tasksPending || habitsPending || projectsPending) return;
    const timer = setTimeout(() => {
      lastSubmittedQueryRef.current = initialQuery;
      if (busy.current) {
        conversationGenRef.current += 1;
        request.cancel();
        busy.current = false;
        setPending('');
      }
      void submit(initialQuery, true);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery, keyReady, hasKey, tasksPending, habitsPending, projectsPending]);

  const loading = state.status === 'loading';
  const showDrafts = !loading && !!drafts?.length;
  const hasInvalidChosen = chosen.some((draft) => draft.action.kind === 'add_task' && !draft.action.title?.trim());
  const hasHabitDelete = chosen.some((draft) => draft.action.kind === 'delete_habit');
  const hasDelete = chosen.some((draft) => draft.action.kind === 'delete_habit' || draft.action.kind === 'delete_task');
  const allDelete = chosen.length > 0 && chosen.every((draft) => draft.action.kind === 'delete_habit' || draft.action.kind === 'delete_task');

  useKeyHandler(
    (event) => {
      if (event.modal) return false;
      if (matchesCombo(event, 'mod+enter')) {
        if (!event.repeat) {
          if (promptText.trim() && !busy.current) void submit();
          else if (!busy.current && chosen.length && !hasInvalidChosen) apply(chosen.map((draft) => draft.action));
        }
        return true;
      }
      if (!event.editing && matchesCombo(event, 'escape')) {
        if (!event.repeat) safeBack();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused },
  );

  const retryLast = () => {
    const last = lastSubmitRef.current;
    if (last) void submit(last.text, last.previewOnly);
    else void submit();
  };

  const clearHistory = () => {
    conversationGenRef.current += 1;
    request.cancel();
    busy.current = false;
    setPending('');
    lastSubmitRef.current = null;
    askChat.set([]);
    setDrafts(null);
    setVisibleCount(40);
    showToast('대화를 지웠습니다.');
  };

  const copyMessage = async (text: string) => {
    try {
      await Clipboard.setStringAsync(text);
      haptic.tap();
      showToast('답변을 복사했습니다.');
    } catch {
      showToast('답변을 복사하지 못했습니다.', { tone: 'error' });
    }
  };

  const footer = (
    <View style={styles.composer}>
      <TextInput
        value={promptText} onChangeText={setPromptText} editable={!loading} multiline
        accessibilityLabel="자유 부탁 메시지" placeholder={history.length ? '답장하거나 새로 부탁하기' : '어떤 일정을 넣을까?'}
        placeholderTextColor={colors.textFaint}
        style={[styles.textInput, { color: colors.text, backgroundColor: colors.surfaceMuted, fontFamily }]} />
      <Button
        label="보내기"
        kind={showDrafts ? 'secondary' : 'primary'}
        disabled={loading || !promptText.trim()}
        onPress={() => void submit()} />
    </View>
  );

  const headerRight = history.length > 0 ? (
    <IconButton name="trash-2" label="대화 지우기" color={colors.textMuted} onPress={() => setConfirmClear(true)} />
  ) : undefined;

  return (
    <AiScreen title="자유 부탁" right={headerRight} footer={footer} scroll={false}>
      <KeyGate>
        <ScrollView
          ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chat}
          onScroll={({ nativeEvent: e }) => {
            followEnd.current = e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 80;
          }}
          scrollEventThrottle={100}
          onContentSizeChange={() => { if (followEnd.current) scrollRef.current?.scrollToEnd({ animated: false }); }}>
          {history.length > visibleCount ? (
            <Button
              label="이전 대화 보기" kind="ghost"
              onPress={() => {
                followEnd.current = false;
                setVisibleCount((count) => count + 40);
              }} />
          ) : null}
          {history.slice(-visibleCount).map((message) => {
            const stamp = formatMessageTime(message.at, zone, now, timeFormat, dayStartHour);
            return (
              <View
                key={message.id}
                style={[
                  styles.bubble,
                  message.role === 'user'
                    ? { alignSelf: 'flex-end', backgroundColor: colors.accentSoft }
                    : { alignSelf: 'flex-start', backgroundColor: colors.surfaceMuted },
                ]}>
                <View style={styles.bubbleHeader}>
                  <View style={styles.bubbleMeta}>
                    <Txt variant="caption" tone="muted">{message.role === 'user' ? '나' : 'AI 비서'}</Txt>
                    {stamp ? <Txt variant="caption" tone="faint" tabular>{stamp}</Txt> : null}
                  </View>
                  {message.role === 'assistant' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="AI 답변 복사"
                      hitSlop={8}
                      onPress={() => void copyMessage(message.text)}
                      style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.6 }]}>
                      <Icon name="copy" size={14} color={colors.textFaint} />
                    </Pressable>
                  ) : null}
                </View>
                <Txt selectable variant="body">{message.text}</Txt>
              </View>
            );
          })}
          {pending ? (
            <View style={[styles.bubble, { alignSelf: 'flex-end', backgroundColor: colors.accentSoft }]}>
              <Txt variant="caption" tone="muted">나</Txt>
              <Txt>{pending}</Txt>
            </View>
          ) : null}
          {loading ? <AiLoading compact message="답장을 작성하고 있어요" onCancel={request.cancel} /> : null}
          {state.status === 'error' ? <AiErrorView kind={state.kind} detail={state.detail} onRetry={retryLast} /> : null}
          {showDrafts ? (
            <View style={styles.drafts}>
              {drafts.map((draft) => (
                <ActionPreviewRow
                  key={draft.key}
                  draft={draft}
                  now={now}
                  listNames={listNames}
                  summary={describeAction(draft.action, {
                    taskById, habitById, habitMeta, duplicateHabitIds, overrides, now, timeFormat, startOfWeek,
                  })}
                  onToggle={() => setDrafts((list) => list?.map((item) => (item.key === draft.key ? { ...item, include: !item.include } : item)) ?? null)}
                  onChangeAction={(nextAction) => setDrafts((list) => list?.map((item) => (item.key === draft.key ? { ...item, action: nextAction } : item)) ?? null)} />
              ))}
              {hasHabitDelete ? (
                <View style={[styles.dangerBanner, { backgroundColor: colors.dangerSoft }]}>
                  <Icon name="alert-triangle" size={16} color={colors.danger} />
                  <Txt variant="small" tone="danger" style={{ flex: 1 }}>
                    습관을 삭제하면 모든 기록이 사라지며 되돌릴 수 없습니다.
                  </Txt>
                </View>
              ) : null}
              <View style={styles.draftActions}>
                <Button label="취소" kind="secondary" onPress={() => setDrafts(null)} style={{ flex: 1 }} />
                <Button
                  label={!chosen.length ? '선택한 항목 없음' : allDelete ? `선택한 ${chosen.length}개 삭제` : `선택한 ${chosen.length}개 적용`}
                  kind={hasDelete ? 'danger' : 'primary'}
                  disabled={!chosen.length || hasInvalidChosen}
                  onPress={() => apply(chosen.map((draft) => draft.action))}
                  style={{ flex: 1.6 }} />
              </View>
            </View>
          ) : null}
          {state.status === 'done' ? <UsageLine result={state.result} /> : null}
          {!history.length && !loading ? (
            <View style={styles.examples}>
              {EXAMPLES.map((example) => <Chip key={example.label} label={example.label} onPress={() => setPromptText(example.prompt)} />)}
            </View>
          ) : null}
        </ScrollView>
      </KeyGate>
      <ConfirmSheet
        visible={confirmClear}
        title="대화를 모두 지울까요?"
        message="저장된 대화 기록이 모두 삭제되며 되돌릴 수 없습니다."
        confirmLabel="지우기"
        onConfirm={clearHistory}
        onClose={() => setConfirmClear(false)} />
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  textInput: { flex: 1, minHeight: 44, maxHeight: 128, borderRadius: radius.md, padding: space.sm, fontSize: 16 },
  chat: { padding: space.lg, gap: space.md },
  bubble: { maxWidth: '92%', padding: space.md, borderRadius: radius.lg, gap: space.xs },
  bubbleHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  bubbleMeta: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  copyBtn: { padding: 2, borderRadius: radius.sm },
  examples: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  drafts: { gap: space.sm },
  draftActions: { flexDirection: 'row', gap: space.sm },
  dangerBanner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  rowWrap: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: space.md, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.sm },
  metaLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 2 },
  priorityMeta: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  sub: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 2 },
  subDot: { width: 10, height: 10, borderRadius: 3, borderWidth: 1.5 },
  inlineEditor: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm },
  inlineField: { gap: 4 },
  inlineInput: { borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.sm, paddingVertical: 8, fontSize: 15 },
  inlineChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  inlineSubHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  inlineAddSub: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 4, paddingVertical: 2 },
  inlineSubRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  inlineSubInput: { flex: 1 },
  inlineFooter: { alignItems: 'flex-end' },
});
