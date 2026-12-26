import { Temporal } from '@js-temporal/polyfill';

import { logicalToday, parsedDue } from '../../lib/dayMath.ts';
import type { HabitTimeOfDay } from '../habits/habitMeta.ts';
import { type HabitPriorityMap, habitRanks } from '../habits/priority.ts';
import type { Habit, Priority, Task } from '../../lib/shared.ts';
import { taskWindow } from './nextTask.ts';

// Pure derivations for the Today tab (no React Native), so they can be tested with node:test.

/** The group that holds tasks without a project (미분류). */
export const INBOX_GROUP = 'inbox';

export type TodayGrouping = 'project' | 'time' | 'priority' | 'none';

export interface TodayGroup {
  /** Stable key used for fold state persistence. */
  key: string;
  projectId: string | null;
  /** Custom label and icon when grouping by time-of-day or priority instead of project. */
  title?: string;
  icon?: 'alert-circle' | 'sunrise' | 'sun' | 'moon' | 'calendar' | 'flag';
  /** Danger tone for an explicit overdue group header. */
  danger?: boolean;
  /** Priority groups prefill text. Time groups also anchor that clock to the displayed day. */
  quickAddText?: string;
  quickAddSlot?: Exclude<TodayTimeSlot, 'all'>;
  /** Hide project name on rows inside this group (true for project grouping). */
  hideProject?: boolean;
  overdue: Task[];
  due: Task[];
  beforeTasks?: Habit[];
  habits?: Habit[];
}

export interface TodayData {
  overdue: Task[];
  due: Task[];
  groups: TodayGroup[];
}

const weekdayNames = ['월', '화', '수', '목', '금', '토', '일'];

// Calendar dots, rows and this screen share one bounded date/time decomposition.
function dueParts(task: Task) {
  const due = parsedDue(task);
  return { date: due?.date ?? null, minutes: task.all_day ? null : due?.minutes ?? null };
}

/**
 * The tasks of one day of 할 일: `due`, those dated that day, and `overdue`, those dated before it (only for today:
 * another day has no 지난 일). `dayOffset` is the day shown, in days from today (0 today, 1 tomorrow, -1 yesterday),
 * counted in each task's own time zone from its logical today (`dayStartHour`).
 */
export function splitToday(
  tasks: readonly Task[],
  compare: (a: Task, b: Task) => number,
  nowMs: number,
  dayStartHour = 0,
  dayOffset = 0,
): { overdue: Task[]; due: Task[] } {
  const buckets = todayBuckets(tasks, nowMs, dayStartHour, dayOffset);
  const overdue: Task[] = [];
  const due: Task[] = [];
  for (const task of tasks) {
    const bucket = buckets.get(task.id);
    if (!bucket) continue;
    if (task.parent_task_id && buckets.has(task.parent_task_id)) continue;
    (bucket === 'overdue' ? overdue : due).push(task);
  }
  overdue.sort(compare);
  due.sort(compare);
  return { overdue, due };
}

function todayBuckets(tasks: readonly Task[], nowMs: number, dayStartHour: number, dayOffset: number) {
  const now = Temporal.Instant.fromEpochMilliseconds(nowMs);
  const todayByZone = new Map<string, Temporal.PlainDate>();
  const buckets = new Map<string, 'overdue' | 'today'>();
  for (const task of tasks) {
    const { date } = dueParts(task);
    if (!date) continue;
    let todayDate = todayByZone.get(task.timezone);
    if (!todayDate) {
      try {
        todayDate = logicalToday(task.timezone, dayStartHour, now).add({ days: dayOffset });
      } catch {
        continue;
      }
      todayByZone.set(task.timezone, todayDate);
    }
    const order = Temporal.PlainDate.compare(date, todayDate);
    if (order < 0 && dayOffset === 0) buckets.set(task.id, 'overdue');
    else if (order === 0) buckets.set(task.id, 'today');
  }
  return buckets;
}

/** The bulk action also moves nested rows and appointments displayed in the separate card. */
export function overdueMoveCount(tasks: readonly Task[], checks: ReadonlySet<string>, nowMs: number, dayStartHour: number) {
  let total = 0;
  let appointments = 0;
  for (const [id, bucket] of todayBuckets(tasks, nowMs, dayStartHour, 0)) {
    if (bucket !== 'overdue') continue;
    total++;
    if (checks.has(id)) appointments++;
  }
  return { total, appointments };
}

export function groupByProject(overdue: readonly Task[], due: readonly Task[], projectIds: readonly string[]): TodayGroup[] {
  const known = new Set(projectIds);
  const byKey = new Map<string, TodayGroup>();
  const groupOf = (task: Task) => {
    const projectId = task.project_id && known.has(task.project_id) ? task.project_id : null;
    const key = projectId ?? INBOX_GROUP;
    let group = byKey.get(key);
    if (!group) {
      group = { key, projectId, hideProject: true, overdue: [], due: [] };
      byKey.set(key, group);
    }
    return group;
  };
  for (const task of overdue) groupOf(task).overdue.push(task);
  for (const task of due) groupOf(task).due.push(task);
  const ordered: TodayGroup[] = [];
  const inbox = byKey.get(INBOX_GROUP);
  if (inbox) ordered.push(inbox);
  for (const id of projectIds) {
    const group = byKey.get(id);
    if (group) ordered.push(group);
  }
  return ordered;
}

/** Splits Today's tasks into 기한 지남, 오전 (00–11), 오후 (12–17), 저녁 (18–23), and 종일. */
export function groupByTimeOfDay(
  overdue: readonly Task[], due: readonly Task[], eveningIds?: ReadonlySet<string>,
  habits: readonly Habit[] = [], habitGroups?: ReadonlyMap<string, HabitTimeOfDay>,
): TodayGroup[] {
  const slots = timeGroups();
  for (const task of due) slots[taskTimeBucket(task, eveningIds)].due.push(task);
  for (const habit of habits) {
    const slot = habitGroups?.get(habit.id) ?? 'anytime';
    (slots[slot === 'anytime' ? 'allday' : slot].beforeTasks ??= []).push(habit);
  }
  const groups: TodayGroup[] = [];
  if (overdue.length > 0) {
    groups.push({ key: 'time-overdue', projectId: null, title: '기한 지남', icon: 'alert-circle', danger: true, overdue: [...overdue], due: [] });
  }
  return groups.concat(Object.values(slots).filter(group => group.due.length || group.beforeTasks?.length));
}

function timeGroups(): Record<TaskTimeBucket, TodayGroup> {
  return {
    morning: { key: 'time-morning', projectId: null, title: '오전', icon: 'sunrise', quickAddSlot: 'morning', overdue: [], due: [] },
    afternoon: { key: 'time-afternoon', projectId: null, title: '오후', icon: 'sun', quickAddSlot: 'afternoon', overdue: [], due: [] },
    evening: { key: 'time-evening', projectId: null, title: '저녁', icon: 'moon', quickAddSlot: 'evening', overdue: [], due: [] },
    allday: { key: 'time-allday', projectId: null, title: '종일', icon: 'calendar', overdue: [], due: [] },
  };
}

export type TodayTimeSlot = 'all' | 'morning' | 'afternoon' | 'evening';
export type TaskTimeBucket = 'morning' | 'afternoon' | 'evening' | 'allday';

/**
 * Classifies a task into 오전 (00–11), 오후 (12–17), 저녁 (18–23 or marked 오늘 저녁), or 종일.
 * Untimed tasks may inherit a bucket from a linked morning/afternoon/evening habit via `linkedBucket`.
 */
export function taskTimeBucket(
  task: Task,
  eveningIds?: ReadonlySet<string>,
  linkedBucket?: (task: Task) => 'morning' | 'afternoon' | 'evening' | null,
): TaskTimeBucket {
  if (eveningIds?.has(task.id)) return 'evening';
  const { minutes } = dueParts(task);
  if (minutes !== null) {
    if (minutes < 12 * 60) return 'morning';
    if (minutes < 18 * 60) return 'afternoon';
    return 'evening';
  }
  const linked = linkedBucket?.(task) ?? null;
  if (linked === 'morning' || linked === 'afternoon' || linked === 'evening') return linked;
  return 'allday';
}

/** The time filters count open rows. Overdue tasks and anytime habits only belong to the all-day total. */
export function timeSlotCounts(
  due: readonly Task[], overdue: number, eveningIds: ReadonlySet<string>,
  linkedBucket: (task: Task) => Exclude<TodayTimeSlot, 'all'> | null,
  openHabitSlots: readonly (Exclude<TodayTimeSlot, 'all'> | 'anytime')[],
): Record<TodayTimeSlot, number> {
  const counts = { all: due.length + overdue + openHabitSlots.length, morning: 0, afternoon: 0, evening: 0 };
  for (const task of due) {
    const bucket = taskTimeBucket(task, eveningIds, linkedBucket);
    if (bucket !== 'allday') counts[bucket] += 1;
  }
  for (const slot of openHabitSlots) {
    if (slot !== 'anytime') counts[slot] += 1;
  }
  return counts;
}

/** Filters tasks for the selected time-of-day tab (`전체 · 오전 · 오후 · 저녁`). */
export function filterTasksByTimeSlot(
  tasks: readonly Task[],
  slot: TodayTimeSlot,
  eveningIds?: ReadonlySet<string>,
  linkedBucket?: (task: Task) => 'morning' | 'afternoon' | 'evening' | null,
): Task[] {
  if (slot === 'all') return [...tasks];
  return tasks.filter((task) => taskTimeBucket(task, eveningIds, linkedBucket) === slot);
}

/** Default QuickAdd time prefill matching the active time-of-day tab. */
export function timeSlotQuickAddPrefill(slot: TodayTimeSlot): string | undefined {
  if (slot === 'morning') return '오전 9시 ';
  if (slot === 'afternoon') return '오후 2시 ';
  if (slot === 'evening') return '저녁 7시 ';
  return undefined;
}

/** A prefilled clock stays on the day selected even after that hour has passed.
 * In today's unfiltered list, keep the parser's usual next-occurrence rule for a bare clock. */
export function dayQuickAddDefaults(dayIso: string | undefined, isToday: boolean, slot: TodayTimeSlot = 'all') {
  return {
    dueToday: true,
    dueDate: isToday && slot === 'all' ? undefined : dayIso,
    initialText: timeSlotQuickAddPrefill(slot),
  };
}

const prioritySpecs: { priority: Priority; key: string; title: string; quickAddText?: string }[] = [
  { priority: 1, key: 'prio-1', title: '!!! 높음', quickAddText: '!!! ' },
  { priority: 2, key: 'prio-2', title: '!! 중간', quickAddText: '!! ' },
  { priority: 3, key: 'prio-3', title: '! 낮음', quickAddText: '! ' },
  { priority: 4, key: 'prio-4', title: '우선순위 없음' },
];

/** Splits Today's tasks into P1 → P4 priority tiers, overdue before today inside each tier. */
export function groupByPriority(overdue: readonly Task[], due: readonly Task[],
  habits: readonly Habit[] = [], meta: HabitPriorityMap = {},
): TodayGroup[] {
  const buckets = new Map<Priority, { overdue: Task[]; due: Task[] }>();
  for (const spec of prioritySpecs) buckets.set(spec.priority, { overdue: [], due: [] });
  for (const task of overdue) buckets.get(task.priority)!.overdue.push(task);
  for (const task of due) buckets.get(task.priority)!.due.push(task);
  const groups: TodayGroup[] = [];
  const ranks = habitRanks(habits, meta);
  for (const spec of prioritySpecs) {
    const bucket = buckets.get(spec.priority)!;
    const members = habits.filter(habit => ranks.get(habit.id) === spec.priority);
    if (bucket.overdue.length + bucket.due.length + members.length === 0) continue;
    groups.push({
      ...(members.length ? { habits: members } : {}),
      key: spec.key,
      projectId: null,
      title: spec.title,
      icon: 'flag',
      quickAddText: spec.quickAddText,
      overdue: bucket.overdue,
      due: bucket.due,
    });
  }
  return groups;
}

export function buildTodayGroups(
  overdue: readonly Task[],
  due: readonly Task[],
  projectIds: readonly string[],
  grouping: TodayGrouping = 'project',
): TodayGroup[] {
  if (grouping === 'time') return groupByTimeOfDay(overdue, due);
  if (grouping === 'priority') return groupByPriority(overdue, due);
  if (grouping === 'none') return [];
  return groupByProject(overdue, due, projectIds);
}

export interface DailyFocusPartition {
  mitTasks: Task[];
  eveningTasks: Task[];
  restOverdue: Task[];
  restDue: Task[];
}

/** Separates pinned Top 3 MITs and "오늘 저녁" tasks from the main daytime list without duplicating rows. */
export function partitionDailyFocus(
  overdue: readonly Task[],
  due: readonly Task[],
  mitIds: readonly string[],
  eveningIds: readonly string[],
): DailyFocusPartition {
  if (!mitIds.length && !eveningIds.length) {
    return { mitTasks: [], eveningTasks: [], restOverdue: [...overdue], restDue: [...due] };
  }
  const byId = new Map<string, Task>();
  for (const task of overdue) byId.set(task.id, task);
  for (const task of due) byId.set(task.id, task);

  const mitSet = new Set<string>();
  const mitTasks: Task[] = [];
  for (const id of mitIds) {
    if (mitSet.has(id)) continue;
    const task = byId.get(id);
    if (task) {
      mitSet.add(id);
      mitTasks.push(task);
    }
  }

  const eveningSet = new Set<string>();
  for (const id of eveningIds) {
    if (!mitSet.has(id) && byId.has(id)) eveningSet.add(id);
  }

  const eveningTasks: Task[] = [];
  const restOverdue: Task[] = [];
  const restDue: Task[] = [];
  for (const task of overdue) {
    if (mitSet.has(task.id)) continue;
    if (eveningSet.has(task.id)) eveningTasks.push(task);
    else restOverdue.push(task);
  }
  for (const task of due) {
    if (mitSet.has(task.id)) continue;
    if (eveningSet.has(task.id)) eveningTasks.push(task);
    else restDue.push(task);
  }

  return { mitTasks, eveningTasks, restOverdue, restDue };
}

export interface TodayBadge {
  id: string;
  label: '지금' | '다음' | '추천';
  /** Its start button wears the word 시작. */
  start?: boolean;
}

/** A recommendation is not a meeting in progress. Keep generic list fallbacks unbadged. */
export function todayBadge(task: Task | null, now: number, recommended: boolean): TodayBadge | null {
  if (!task) return null;
  const window = taskWindow(task, now);
  if (window === 'active') return { id: task.id, label: '지금' };
  return window === 'untimed' && recommended ? { id: task.id, label: '추천' } : null;
}

/** Share of today's tasks already done, for the day overview; null when there is nothing today. */
export function dayProgress(open: number, done: number): number | null {
  const total = open + done;
  if (total <= 0) return null;
  return Math.max(0, Math.min(1, done / total));
}

/**
 * The task rows on screen, in order: what the cursor walks and 전체 선택 takes. Rows folded away (지난 일, a group) are
 * left out, so a batch never reaches a task the owner does not see. Groups unfold while selecting.
 */
export function shownTasks({ past, pastOpen, groups, foldedGroups, selecting, mit, evening, flat }: {
  past: readonly Task[]; pastOpen: boolean; groups: readonly TodayGroup[] | null; foldedGroups: ReadonlySet<string>;
  selecting: boolean; mit: readonly Task[]; evening: readonly Task[]; flat: readonly Task[];
}): Task[] {
  const first = pastOpen ? past : [];
  if (!groups) return [...first, ...flat];
  return [...first, ...mit, ...groups.flatMap(group => (
    !selecting && foldedGroups.has(group.key) ? [] : [...group.overdue, ...group.due]
  )), ...evening];
}

/** Only tasks in the visible time bucket may be moved by the scoped action.
 * Counts deliberately exclude habit rows, completions and projected repeats. */
export function tomorrowChoices(all: readonly Task[], visible: readonly Task[], label?: string) {
  if (!label) return [{ label: `남은 일 ${all.length}개 내일로`, tasks: all }];
  return [
    { label: visible.length ? `${label} ${visible.length}개만 내일로` : `${label}에 남은 할 일 없음`, tasks: visible },
    { label: `하루 전체 ${all.length}개 내일로`, tasks: all },
  ];
}

export interface AutoSlotAssignment {
  task: Task;
  minutes: number;
  duration: number;
}

/**
 * Local zero-AI-key slot packer: assigns unscheduled (all-day) today tasks into open 30-min-aligned slots
 * after `nowMinutes` without overlapping existing timed blocks.
 */
export function planAutoTimeSlots(
  allDayTasks: readonly Task[],
  existingBlocks: readonly { start: number; duration: number }[],
  nowMinutes: number,
  options: { defaultDuration?: number; stepMinutes?: number; endOfDayMinutes?: number } = {},
): AutoSlotAssignment[] {
  if (!allDayTasks.length) return [];
  const defaultDuration = options.defaultDuration ?? 30;
  const step = options.stepMinutes ?? 30;
  const endOfDay = options.endOfDayMinutes ?? 23 * 60 + 30;
  const occupied = existingBlocks.map((b) => ({ start: b.start, duration: Math.max(15, b.duration) }));
  const startFloor = Math.max(0, Math.ceil((nowMinutes + 5) / step) * step);
  const ordered = [...allDayTasks].sort(
    (a, b) => a.priority - b.priority || a.position - b.position || (a.id < b.id ? -1 : 1),
  );
  const assignments: AutoSlotAssignment[] = [];
  for (const task of ordered) {
    const duration = Math.max(15, task.duration_minutes ?? defaultDuration);
    const maxStart = Math.min(endOfDay, 24 * 60 - duration);
    let placedAt: number | null = null;
    for (let slot = startFloor; slot <= maxStart; slot += step) {
      const overlaps = occupied.some((b) => slot < b.start + b.duration && slot + duration > b.start);
      if (!overlaps) {
        placedAt = slot;
        break;
      }
    }
    if (placedAt !== null) {
      occupied.push({ start: placedAt, duration });
      assignments.push({ task, minutes: placedAt, duration });
    }
  }
  return assignments;
}

export function deriveToday(
  tasks: readonly Task[], compare: (a: Task, b: Task) => number, projectIds: readonly string[], nowMs: number,
  grouping: TodayGrouping = 'project',
  dayStartHour = 0,
  dayOffset = 0,
): TodayData {
  const { overdue, due } = splitToday(tasks, compare, nowMs, dayStartHour, dayOffset);
  const groups = buildTodayGroups(overdue, due, projectIds, grouping);
  return { overdue, due, groups };
}

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

/** A minute tick should only invalidate sortable lists if a row's clock or wait label changed. */
export function createRowContextReuser() {
  let elapsed = new Set<string>();
  let waitLabels = new Map<string, string>();
  return (ids: Set<string>, labels: Map<string, string>) => {
    if (ids.size !== elapsed.size || [...ids].some(id => !elapsed.has(id))) elapsed = ids;
    if (labels.size !== waitLabels.size || [...labels].some(([id, label]) => waitLabels.get(id) !== label)) waitLabels = labels;
    return { elapsed, waitLabels };
  };
}

export function createTodayReuser(): (next: TodayData) => TodayData {
  let last: TodayData | null = null;
  return (next) => {
    const prev = last;
    if (!prev) {
      last = next;
      return next;
    }
    const overdue = sameItems(prev.overdue, next.overdue) ? prev.overdue : next.overdue;
    const due = sameItems(prev.due, next.due) ? prev.due : next.due;
    const prevGroups = new Map(prev.groups.map((group) => [group.key, group]));
    const groups = next.groups.map((group) => {
      const old = prevGroups.get(group.key);
      if (!old) return group;
      const groupOverdue = sameItems(old.overdue, group.overdue) ? old.overdue : group.overdue;
      const groupDue = sameItems(old.due, group.due) ? old.due : group.due;
      return groupOverdue === old.overdue
        && groupDue === old.due
        && old.projectId === group.projectId
        && old.title === group.title
        && old.icon === group.icon
        && old.danger === group.danger
        && old.hideProject === group.hideProject
        && old.quickAddText === group.quickAddText
        && old.quickAddSlot === group.quickAddSlot
        ? old
        : { ...group, overdue: groupOverdue, due: groupDue };
    });
    const result: TodayData = {
      overdue, due, groups: sameItems(prev.groups, groups) ? prev.groups : groups,
    };
    if (result.overdue === prev.overdue && result.due === prev.due && result.groups === prev.groups) return prev;
    last = result;
    return result;
  };
}

function clock(minutes: number, timeFormat: '12h' | '24h' = '12h'): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  if (timeFormat === '24h') return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  return (hour < 12 ? '오전' : '오후') + ' ' + (hour % 12 === 0 ? 12 : hour % 12) + ':' + String(minute).padStart(2, '0');
}

export function buildShareText({ date, overdue, due, doneTitles, projectName, timeFormat = '12h' }: {
  date: Temporal.PlainDate;
  overdue: readonly Task[];
  due: readonly Task[];
  doneTitles: readonly string[];
  projectName: (projectId: string) => string | undefined;
  timeFormat?: '12h' | '24h';
}): string | null {
  if (!overdue.length && !due.length && !doneTitles.length) return null;
  const line = (task: Task, late: boolean) => {
    let text = '☐ ' + task.title;
    if (late) text += ' (기한 지남)';
    const minutes = late ? null : dueParts(task).minutes;
    if (minutes !== null) text += ' · ' + clock(minutes, timeFormat);
    const project = task.project_id ? projectName(task.project_id) : undefined;
    if (project) text += ' · ' + project;
    return text;
  };
  const lines = [`${date.month}월 ${date.day}일 (${weekdayNames[date.dayOfWeek - 1]}) 할 일`];
  for (const task of overdue) lines.push(line(task, true));
  for (const task of due) lines.push(line(task, false));
  if (doneTitles.length) {
    lines.push('', `완료 ${doneTitles.length}개`);
    for (const title of doneTitles) lines.push('☑ ' + title);
  }
  return lines.join('\n');
}

/** The day 할 일 shows, as a word for its chip, toasts and screen reader: 오늘, 내일, 모레, 어제, or 12월 5일. */
export function dayWord(day: { month: number; day: number }, offset: number): string {
  if (offset === 0) return '오늘';
  if (offset === 1) return '내일';
  if (offset === 2) return '모레';
  if (offset === -1) return '어제';
  return `${day.month}월 ${day.day}일`;
}
