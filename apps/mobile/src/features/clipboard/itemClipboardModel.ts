import type { TaskPomo } from '../../../../../packages/shared/taskPomodoro.ts';
import type { LinkedApp } from '../appLink/model.ts';
import { isHiddenTag, type TaskKind } from '../tasks/taskKind.ts';
import { Temporal } from '@js-temporal/polyfill';

import { dueMinutes, instantFor } from '../../lib/dayMath.ts';
import { withJosa } from '../../lib/josa.ts';
import type { Habit, HabitCadence, Priority, RecurrenceMode, Task, TaskInput } from '../../lib/shared.ts';
import type { HabitMeta, HabitTimeOfDay } from '../habits/habitMeta.ts';
import type { PomodoroStep } from '../routineRun/durations.ts';

// Pure model and context-aware paste resolution for the in-app task & habit clipboard.
// Kept free of React Native and `@/` path aliases so `node --test` verifies every rule directly.

export interface CopiedSubtask {
  taskKind?: TaskKind;
  app?: LinkedApp;
  /** Its own 뽀모도로. */
  pomo?: TaskPomo;
  title: string;
  priority: Priority;
  duration_minutes: number | null;
  notes: string | null;
}

export interface CopiedTaskItem {
  taskKind?: TaskKind;
  app?: LinkedApp;
  /** Its own 뽀모도로. */
  pomo?: TaskPomo;
  title: string;
  notes: string | null;
  priority: Priority;
  duration_minutes: number | null;
  recurrence_rule: string | null;
  recurrence_mode: RecurrenceMode;
  recurrence_local_time: string | null;
  all_day: boolean;
  /** Local minutes-of-day (0..1439) when original had a clock time, else null. */
  timeMinutes: number | null;
  timezone: string;
  project_id: string | null;
  section_id: string | null;
  tagNames: string[];
  subtasks: CopiedSubtask[];
}

export interface CopiedHabitMeta {
  priority?: HabitMeta['priority'];
  timeOfDay?: HabitTimeOfDay;
  days?: string | readonly string[];
  weekdays?: number[];
  app?: string;
  appLabel?: string;
  minutes?: number;
  pomodoro?: PomodoroStep;
  emoji?: string;
  color?: string;
  quote?: string;
}

export interface CopiedHabitItem {
  name: string;
  cadence: HabitCadence;
  target_count: number;
  timezone: string;
  meta: CopiedHabitMeta;
  reminder: string | null;
}

export type ClipboardPayload =
  | { kind: 'tasks'; items: CopiedTaskItem[]; copiedAt: number }
  | { kind: 'habits'; items: CopiedHabitItem[]; copiedAt: number };

export type TaskPasteTimeSlot = 'all' | 'morning' | 'afternoon' | 'evening';

export interface TaskPasteTarget {
  /** YYYY-MM-DD target date (e.g. from 할 일 tab's active day or 예정 tab's selected date). Undefined creates an undated task (e.g. 목록 tab). */
  dateIso?: string;
  /** Time-of-day slot on 할 일 tab ('all' | 'morning' | 'afternoon' | 'evening'). */
  timeSlot?: TaskPasteTimeSlot;
  /** Explicit project target (e.g. from 목록 tab; undefined = keep original project, null = 미분류/Inbox). */
  projectId?: string | null;
  /** Explicit section target (undefined = keep original if same project else null). */
  sectionId?: string | null;
  /** Device timezone fallback. */
  timezone: string;
}

export interface HabitPasteTarget {
  /** Explicit time-of-day group (e.g. 'morning' | 'afternoon' | 'evening' | 'anytime'); undefined = keep original. */
  timeOfDay?: HabitTimeOfDay;
  /** Active day-kind filter ('all' | built-in or custom DayKind): specific kind overrides `meta.days`; 'all'/undefined keeps original. */
  dayKindFilter?: string;
  /** Device timezone fallback. */
  timezone: string;
}

export interface ResolvedTaskPasteSpec {
  input: Omit<TaskInput, 'id'>;
  tagNames: string[];
  subtasks: CopiedSubtask[];
}

export interface ResolvedHabitPasteSpec {
  input: {
    name: string;
    cadence: HabitCadence;
    target_count: number;
    timezone: string;
  };
  meta: CopiedHabitMeta;
  reminder: string | null;
}

const MORNING_END = 12 * 60;
const AFTERNOON_END = 18 * 60;
const DAY_END = 24 * 60;

const DEFAULT_SLOT_MINUTES: Record<Exclude<TaskPasteTimeSlot, 'all'>, number> = {
  morning: 9 * 60,
  afternoon: 14 * 60,
  evening: 19 * 60,
};

const TASK_TIME_SLOT_LABELS: Record<Exclude<TaskPasteTimeSlot, 'all'>, string> = {
  morning: '오전',
  afternoon: '오후',
  evening: '저녁',
};

const HABIT_TIME_LABELS: Record<HabitTimeOfDay, string> = {
  morning: '아침',
  afternoon: '오후',
  evening: '저녁',
  anytime: '언제든',
};

const DAY_KIND_LABELS: Record<string, string> = {
  work: '출근하는 날',
  rest: '쉬는 날',
};

function formatRecurrenceLocalTime(minutes: number): string {
  const safe = ((Math.round(minutes) % DAY_END) + DAY_END) % DAY_END;
  const hour = Math.floor(safe / 60);
  const minute = safe % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

function cloneHabitMeta(meta?: CopiedHabitMeta): CopiedHabitMeta {
  if (!meta) return {};
  const copy: CopiedHabitMeta = {};
  if (meta.timeOfDay && meta.timeOfDay !== 'anytime') copy.timeOfDay = meta.timeOfDay;
  if (typeof meta.days === 'string' && meta.days.trim() && meta.days !== 'all') {
    copy.days = meta.days;
  } else if (Array.isArray(meta.days)) {
    const cleaned = [...new Set(meta.days.filter((item): item is string => typeof item === 'string' && item.trim().length > 0 && item !== 'all'))];
    if (cleaned.length === 1) copy.days = cleaned[0];
    else if (cleaned.length > 1) copy.days = cleaned;
  }
  if (meta.priority) copy.priority = meta.priority;
  if (meta.weekdays && meta.weekdays.length > 0) copy.weekdays = [...meta.weekdays];
  if (meta.app) copy.app = meta.app;
  if (meta.appLabel) copy.appLabel = meta.appLabel;
  if (meta.minutes !== undefined) copy.minutes = meta.minutes;
  if (meta.pomodoro) {
    const pomodoro: PomodoroStep = {
      focus: meta.pomodoro.focus,
      rest: meta.pomodoro.rest,
      ...(meta.pomodoro.rounds !== undefined ? { rounds: meta.pomodoro.rounds } : {}),
    };
    if (meta.pomodoro.subjects) {
      pomodoro.subjects = meta.pomodoro.subjects.map((subject) => ({ ...subject }));
    }
    copy.pomodoro = pomodoro;
  }
  if (meta.emoji) copy.emoji = meta.emoji;
  if (meta.color) copy.color = meta.color;
  if (meta.quote) copy.quote = meta.quote;
  return copy;
}

/** Captures a portable snapshot of a task, its clock time, tags, and open subtasks sorted by position. */
export function snapshotTask(
  task: Task,
  opts: { kindOf?: (id: string) => TaskKind; appOf?: (id: string) => LinkedApp | undefined; pomoOf?: (id: string) => TaskPomo | undefined; tagNames?: readonly string[]; subtasks?: readonly Task[] } = {},
): CopiedTaskItem {
  const ownPart = (id: string) => {
    const app = opts.appOf?.(id), pomo = opts.pomoOf?.(id);
    return { ...(app && { app }), ...(pomo && { pomo }) };
  };
  const seenTags = new Set<string>();
  const tagNames: string[] = [];
  for (const raw of opts.tagNames ?? []) {
    const trimmed = raw.trim();
    if (!trimmed || isHiddenTag(trimmed) || seenTags.has(trimmed)) continue;
    seenTags.add(trimmed);
    tagNames.push(trimmed);
  }

  const subtasks: CopiedSubtask[] = [...(opts.subtasks ?? [])]
    .filter((child) => !child.completed_at)
    .sort((a, b) => a.position - b.position)
    .map((child) => ({
      ...(opts.kindOf && { taskKind: opts.kindOf(child.id) }),
      ...ownPart(child.id),
      title: child.title,
      priority: child.priority,
      duration_minutes: child.duration_minutes,
      notes: child.notes,
    }));

  const project_id = task.project_id ?? null;
  const section_id = project_id !== null ? (task.section_id ?? null) : null;

  return {
    ...(opts.kindOf && { taskKind: opts.kindOf(task.id) }),
    ...ownPart(task.id),
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    duration_minutes: task.duration_minutes,
    recurrence_rule: task.recurrence_rule,
    recurrence_mode: task.recurrence_mode,
    recurrence_local_time: task.recurrence_local_time,
    all_day: task.all_day,
    timeMinutes: dueMinutes(task),
    timezone: task.timezone,
    project_id,
    section_id,
    tagNames,
    subtasks,
  };
}

/** Captures a portable snapshot of a habit, deep-cloning its metadata while omitting `after` links. */
export function snapshotHabit(
  habit: Habit,
  meta?: CopiedHabitMeta,
  reminder?: string | null,
): CopiedHabitItem {
  return {
    name: habit.name,
    cadence: habit.cadence,
    target_count: habit.target_count,
    timezone: habit.timezone,
    meta: cloneHabitMeta(meta),
    reminder: reminder ?? null,
  };
}

function resolveMinutesForSlot(
  originalMinutes: number | null,
  timeSlot: TaskPasteTimeSlot | undefined,
): number | null {
  if (timeSlot === 'morning') {
    return originalMinutes !== null && originalMinutes >= 0 && originalMinutes < MORNING_END
      ? originalMinutes
      : DEFAULT_SLOT_MINUTES.morning;
  }
  if (timeSlot === 'afternoon') {
    return originalMinutes !== null && originalMinutes >= MORNING_END && originalMinutes < AFTERNOON_END
      ? originalMinutes
      : DEFAULT_SLOT_MINUTES.afternoon;
  }
  if (timeSlot === 'evening') {
    return originalMinutes !== null && originalMinutes >= AFTERNOON_END && originalMinutes < DAY_END
      ? originalMinutes
      : DEFAULT_SLOT_MINUTES.evening;
  }
  return originalMinutes;
}

/** Resolves a copied task into a ready-to-create payload adapted to the destination date, time slot, and list. */
export function resolveTaskPasteSpec(
  item: CopiedTaskItem,
  target: TaskPasteTarget,
): ResolvedTaskPasteSpec {
  const timezone = item.timezone || target.timezone || 'UTC';

  let project_id: string | null;
  let section_id: string | null;
  if ('projectId' in target && target.projectId !== undefined) {
    project_id = target.projectId;
    if (project_id === null) {
      section_id = null;
    } else if (target.sectionId !== undefined) {
      section_id = target.sectionId;
    } else {
      section_id = project_id === item.project_id ? item.section_id : null;
    }
  } else {
    project_id = item.project_id;
    section_id = project_id !== null ? item.section_id : null;
  }

  let due_at: string | null = null;
  let all_day = false;
  let recurrence_rule: string | null = null;
  let recurrence_mode: RecurrenceMode = 'schedule';
  let recurrence_local_time: string | null = null;

  if (target.dateIso) {
    const date = Temporal.PlainDate.from(target.dateIso);
    const minutes = resolveMinutesForSlot(item.timeMinutes, target.timeSlot);
    due_at = instantFor(date, minutes, timezone);
    all_day = minutes === null;
    if (item.recurrence_rule) {
      recurrence_rule = item.recurrence_rule;
      recurrence_mode = item.recurrence_mode;
      recurrence_local_time = minutes === null ? null : formatRecurrenceLocalTime(minutes);
    }
  }

  const input: Omit<TaskInput, 'id'> = {
    title: item.title,
    notes: item.notes,
    priority: item.priority,
    duration_minutes: item.duration_minutes,
    timezone,
    project_id,
    section_id,
    due_at,
    all_day,
    recurrence_rule,
    recurrence_mode,
    recurrence_local_time,
  };

  return {
    input,
    tagNames: [...item.tagNames],
    subtasks: item.subtasks.map((sub) => ({ ...sub })),
  };
}

/** Resolves a copied habit into a ready-to-create payload adapted to the active time-of-day group and day-kind filter. */
export function resolveHabitPasteSpec(
  item: CopiedHabitItem,
  target: HabitPasteTarget,
): ResolvedHabitPasteSpec {
  const meta = cloneHabitMeta(item.meta);

  if (target.timeOfDay !== undefined) {
    if (target.timeOfDay === 'anytime') delete meta.timeOfDay;
    else meta.timeOfDay = target.timeOfDay;
  }

  if (target.dayKindFilter && target.dayKindFilter !== 'all') {
    meta.days = target.dayKindFilter;
  }

  return {
    input: {
      name: item.name,
      cadence: item.cadence,
      target_count: item.target_count,
      timezone: item.timezone || target.timezone || 'UTC',
    },
    meta,
    reminder: item.reminder,
  };
}

/** Concise label naming what is currently on the clipboard (e.g. `‘독서’`, `할 일 2개`, `습관 3개`). */
export function clipboardSummaryLabel(payload: ClipboardPayload): string {
  if (payload.items.length === 0) return '';
  if (payload.kind === 'tasks') {
    return payload.items.length === 1 ? `‘${payload.items[0].title}’` : `할 일 ${payload.items.length}개`;
  }
  return payload.items.length === 1 ? `‘${payload.items[0].name}’` : `습관 ${payload.items.length}개`;
}

/** Concise Korean description of where a paste will land (e.g. `'내일 · 오후'`, `'업무 목록'`, `'오후 · 쉬는 날'`). */
export function pasteLocationLabel(opts: {
  dateLabel?: string;
  timeSlot?: TaskPasteTimeSlot;
  listName?: string;
  timeOfDay?: HabitTimeOfDay;
  dayKindFilter?: string;
  dayKindLabel?: string;
}): string {
  const parts: string[] = [];

  const dateLabel = opts.dateLabel?.trim();
  if (dateLabel) parts.push(dateLabel);

  if (opts.timeSlot && opts.timeSlot !== 'all') {
    parts.push(TASK_TIME_SLOT_LABELS[opts.timeSlot]);
  }

  const listName = opts.listName?.trim();
  if (listName) {
    parts.push(listName === '미분류' || listName.endsWith('목록') ? listName : `${listName} 목록`);
  }

  if (opts.timeOfDay) {
    parts.push(HABIT_TIME_LABELS[opts.timeOfDay]);
  }

  if (opts.dayKindFilter && opts.dayKindFilter !== 'all') {
    const label = opts.dayKindLabel?.trim() || DAY_KIND_LABELS[opts.dayKindFilter];
    if (label) parts.push(label);
  }

  return parts.join(' · ');
}

/** Turns a `pasteLocationLabel` into a natural PasteBanner hint (e.g. `'오후로 자동 설정'`, `'업무 목록에 추가'`). */
export function pasteAutoHint(locationLabel: string): string {
  const trimmed = locationLabel.trim();
  if (!trimmed) return '';
  if (trimmed === '미분류' || trimmed.endsWith('목록')) {
    return `${trimmed}에 추가`;
  }
  return `${withJosa(trimmed, '으로/로')} 자동 설정`;
}
