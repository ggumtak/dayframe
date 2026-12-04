import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, TextInput, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Chip, Icon, IconButton, safeBack, Txt } from '@/components/ui';
import { useHabitActions, useHabits } from '@/data/habits';
import { nextPosition, useProjects, useTaskActions, useTasks } from '@/data/tasks';
import { appendChat, askChat } from '@/features/ai/askChat';
import { runAi } from '@/features/ai/client';
import { AiErrorView, AiLoading, AiScreen, KeyGate, Toggle, UsageLine } from '@/features/ai/components';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { PRIORITY_LABEL } from '@/features/ai/labels';
import { COMMAND_SYSTEM, type CommandHabitInput, type CommandTaskInput, commandUser } from '@/features/ai/prompts';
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
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { setTaskLink } from '@/features/tasks/taskLinks';
import { schedulePatch } from '@/features/tasks/useTaskFlow';
import { deviceTimeZone, dueDate, dueMinutes, formatDate, formatDurationMinutes, formatTime, instantFor, Temporal, today } from '@/lib/dates';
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

function ActionPreviewRow({
  draft,
  summary,
  onToggle,
}: {
  draft: DraftAction;
  summary: ActionSummary;
  onToggle: () => void;
}) {
  const { colors } = useTheme();
  const tagTextColor = summary.danger ? colors.danger : colors.textMuted;

  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: draft.include }}
      accessibilityLabel={`${KIND_LABEL[draft.action.kind]} ${summary.title}`}
      onPress={onToggle}
      style={[styles.row, { borderBottomColor: colors.border, opacity: draft.include ? 1 : 0.55 }]}>
      <Toggle on={draft.include} onPress={onToggle} label={`${summary.title} 선택`} />
      <View style={{ flex: 1, gap: 4 }}>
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
        {summary.subtasks.map((sub, idx) => (
          <View key={`${sub}-${idx}`} style={styles.sub}>
            <View style={[styles.subDot, { borderColor: colors.textFaint }]} />
            <Txt variant="small" tone="muted" style={{ flex: 1 }}>{sub}</Txt>
          </View>
        ))}
      </View>
    </Pressable>
  );
}

/** 자유 부탁: natural-language command center for tasks, reminders, and habits with preview before applying. */
export default function AskAssistant() {
  const { colors } = useTheme();
  const isFocused = useScreenFocused();
  const zone = deviceTimeZone();
  const now = today(zone);
  const { timeFormat, startOfWeek } = usePersonalPrefs();
  const { data: projects, isPending: projectsPending } = useProjects();
  const { data: openTasks, isPending: tasksPending } = useTasks();
  const { data: allHabits, isPending: habitsPending } = useHabits();
  const habitMeta = useHabitMetaMap();
  const overrides = useReminderOverrides();
  const taskActions = useTaskActions();
  const habitActions = useHabitActions();
  const { ready: keyReady, hasKey } = useAiKeyStatus();
  const request = useAiRequest<CommandReply>();

  const { q, text: carried } = useLocalSearchParams<{ q?: string; text?: string }>();
  const initialQuery = typeof q === 'string' && q.trim() ? q.trim() : '';
  const [promptText, setPromptText] = useState(initialQuery || (typeof carried === 'string' ? carried : ''));
  const history = askChat.useValue();
  const [visibleCount, setVisibleCount] = useState(40);
  const [pending, setPending] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const followEnd = useRef(true);
  const busy = useRef(false);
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

  const contextTasks = useMemo<CommandTaskInput[]>(() => {
    const prioritized = activeTasks.slice().sort((a, b) => {
      if (a.due_at && b.due_at) return a.due_at < b.due_at ? -1 : a.due_at > b.due_at ? 1 : a.priority - b.priority;
      if (a.due_at) return -1;
      if (b.due_at) return 1;
      return a.priority - b.priority;
    }).slice(0, MAX_CONTEXT_TASKS);

    return prioritized.map((task) => ({
      id: task.id,
      title: task.title,
      dueDate: dueDate(task)?.toString() ?? null,
      dueMinutes: dueMinutes(task),
      durationMinutes: task.duration_minutes,
      priority: task.priority,
      list: task.project_id ? projectById.get(task.project_id) ?? null : null,
      reminder: overrides.tasks[task.id] ?? null,
    }));
  }, [activeTasks, projectById, overrides.tasks]);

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
    const todayNow = today(zone);
    const applied: string[] = [];
    const appliedKinds: CommandActionKind[] = [];
    const placed = new Map<string, number>();
    const undoSteps: (() => void)[] = [];
    let appliedCount = 0;
    let allUndoable = true;
    let hadHabitDelete = false;

    for (const action of actions) {
      if (appliedActions.current.has(action)) continue;
      const countBefore = appliedCount;
      const liveMeta = getHabitMetaMap();
      const summary = describeAction(action, {
        taskById, habitById, habitMeta: liveMeta, duplicateHabitIds, overrides, now: todayNow, timeFormat, startOfWeek,
      });

      if (action.kind === 'add_task' && action.title) {
        const projectId = action.list && action.list !== 'inbox' ? projectByName.get(action.list) ?? null : null;
        const slot = projectId ?? '';
        const base = placed.get(slot)
          ?? nextPosition(activeTasks.filter((task) => !task.parent_task_id && (task.project_id ?? '') === slot));
        placed.set(slot, base + 1024);
        const date = action.date && action.date !== 'clear' ? parseIsoDate(action.date) : null;
        const minutes = typeof action.minutes === 'number' ? action.minutes : null;
        const parentId = taskActions.create({
          input: {
            title: action.title,
            priority: action.priority ?? 4,
            timezone: zone,
            position: base,
            ...(projectId ? { project_id: projectId } : {}),
            ...(date ? { due_at: instantFor(date, minutes, zone), all_day: minutes === null } : {}),
            ...(typeof action.durationMinutes === 'number' ? { duration_minutes: action.durationMinutes } : {}),
            ...(action.notes ? { notes: action.notes } : {}),
          },
        });
        action.subtasks.forEach((subTitle, index) => {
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
        if (!existing) continue;
        taskActions.complete(existing);
        if (!existing.recurrence_rule) {
          undoSteps.push(() => taskActions.reopen(existing));
        } else {
          allUndoable = false;
        }
        appliedCount += 1;
      } else if (action.kind === 'delete_task' && action.taskId) {
        const existing = taskById.get(action.taskId);
        if (!existing) continue;
        taskActions.remove(existing.id);
        setTaskReminder(existing.id, null);
        setTaskLink(existing.id, undefined);
        allUndoable = false;
        appliedCount += 1;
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

    const onlyDeletes = appliedKinds.every((kind) => kind === 'delete_habit' || kind === 'delete_task');
    const toastMessage = onlyDeletes ? `${appliedCount}개 삭제했습니다.` : `${appliedCount}개 반영했습니다.`;
    if (allUndoable && undoSteps.length > 0) {
      showToast(toastMessage, {
        actionLabel: '실행 취소',
        onAction: () => {
          undoSteps.forEach((step) => step());
          appendChat({ role: 'assistant', text: '실행을 취소했어요.\n' + applied.join('\n') });
        },
      });
    } else {
      showToast(toastMessage);
    }
  };

  const submit = async (override?: string, previewOnly = false) => {
    const text = (override ?? promptText).trim();
    if (!text || busy.current) return;
    busy.current = true;
    followEnd.current = true;
    lastSubmitRef.current = { text, previewOnly };
    setDrafts(null);
    setPending(text);
    setPromptText('');
    const currentInstant = Temporal.Now.instant();
    const currentToday = currentInstant.toZonedDateTimeISO(zone).toPlainDate();
    const result = await request.run((signal) => runAi({
      feature: 'ask',
      system: COMMAND_SYSTEM,
      user: commandUser(text, nowContext(currentInstant, zone), {
        listNames,
        tasks: contextTasks,
        habits: contextHabits,
        history,
      }),
      schema: commandSchema({
        listNames,
        taskIds: contextTasks.map((task) => task.id),
        habitIds: contextHabits.map((habit) => habit.id),
        today: currentToday,
      }),
      effort: 'medium',
      signal,
    }));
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

  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (autoSubmitted.current || !initialQuery || !keyReady || !hasKey || tasksPending || habitsPending || projectsPending) return;
    autoSubmitted.current = true;
    void submit(initialQuery, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery, keyReady, hasKey, tasksPending, habitsPending, projectsPending]);

  useKeyHandler(
    (event) => {
      if (event.modal) return false;
      if (matchesCombo(event, 'mod+enter')) {
        if (!event.repeat) {
          if (promptText.trim() && !busy.current) void submit();
          else if (!busy.current && chosen.length) apply(chosen.map((draft) => draft.action));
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

  const loading = state.status === 'loading';
  const showDrafts = !loading && !!drafts?.length;
  const hasHabitDelete = chosen.some((draft) => draft.action.kind === 'delete_habit');
  const hasDelete = chosen.some((draft) => draft.action.kind === 'delete_habit' || draft.action.kind === 'delete_task');
  const allDelete = chosen.length > 0 && chosen.every((draft) => draft.action.kind === 'delete_habit' || draft.action.kind === 'delete_task');

  const retryLast = () => {
    const last = lastSubmitRef.current;
    if (last) void submit(last.text, last.previewOnly);
    else void submit();
  };

  const clearHistory = () => {
    askChat.set([]);
    setDrafts(null);
    request.reset();
    setVisibleCount(40);
    showToast('대화를 지웠습니다.');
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
          {history.slice(-visibleCount).map((message) => (
            <View
              key={message.id}
              style={[
                styles.bubble,
                message.role === 'user'
                  ? { alignSelf: 'flex-end', backgroundColor: colors.accentRamp[0] }
                  : { alignSelf: 'flex-start', backgroundColor: colors.surfaceMuted },
              ]}>
              <Txt variant="caption" tone="muted">{message.role === 'user' ? '나' : 'AI 비서'}</Txt>
              <Txt selectable variant="body">{message.text}</Txt>
            </View>
          ))}
          {pending ? (
            <View style={[styles.bubble, { alignSelf: 'flex-end', backgroundColor: colors.accentRamp[0] }]}>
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
                  summary={describeAction(draft.action, {
                    taskById, habitById, habitMeta, duplicateHabitIds, overrides, now, timeFormat, startOfWeek,
                  })}
                  onToggle={() => setDrafts((list) => list?.map((item) => (item.key === draft.key ? { ...item, include: !item.include } : item)) ?? null)} />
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
                  disabled={!chosen.length}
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
  examples: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  drafts: { gap: space.sm },
  draftActions: { flexDirection: 'row', gap: space.sm },
  dangerBanner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.sm },
  metaLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 2 },
  priorityMeta: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  sub: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 2 },
  subDot: { width: 10, height: 10, borderRadius: 3, borderWidth: 1.5 },
});
