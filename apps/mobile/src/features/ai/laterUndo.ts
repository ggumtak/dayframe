import type { Habit, HabitLog, Tag, Task, TaskTag } from '../../lib/shared.ts';
import { undoBatch } from '../habitSteps/assistant.ts';
import { isHiddenTag, type TaskKind } from '../tasks/taskKind.ts';
import type { CommandAction } from './schemas.ts';

/*
 * The undo under 에일리's last change. It stays while the chat is open, so unlike the one in a toast it may be used after
 * the owner has edited the same things. Its steps put back an older state, so each change remembers how its task or habit
 * looked right afterwards: one that looks different by then is left alone.
 */

/** Everything a change can be compared by. */
export interface UndoWorld {
  tasks: readonly Task[];
  projects: readonly { id: string; name: string }[];
  tags: readonly Tag[];
  taskTags: readonly TaskTag[];
  /** Known kinds only (see projectKinds). */
  kinds: ReadonlyMap<string, TaskKind>;
  /** 오늘의 핵심, 오늘 저녁, the reminder, the app and what comes before it, per task. */
  taskExtras: (id: string) => unknown;
  habits: readonly Habit[];
  /** Undefined when this phone has not read the habit's records. */
  habitLogs: (id: string) => readonly HabitLog[] | undefined;
  /** Its settings on this phone, and the reminder. */
  habitExtras: (id: string) => unknown;
  habitSteps: (id: string) => unknown;
}

const TASK_KINDS = ['add_task', 'update_task', 'complete_task', 'reopen_task', 'skip_task_occurrence'];
const HABIT_KINDS = ['add_habit', 'update_habit', 'log_habit', 'archive_habit', 'unarchive_habit', 'set_habit_reminder'];

export interface AppliedItem {
  action: CommandAction;
  /** The task or habit; the new one for an addition. */
  id: string;
  /** The logical day it was made on, which a habit record without a date is for. */
  day: string;
  /** How the chat names the change. */
  line: string;
  steps: (() => unknown)[];
}
interface Look { body: string; kind?: TaskKind }
export interface LaterUndo { items: { item: AppliedItem; look: Look }[] }

const targetOf = ({ action: { kind, operation, stepProposal } }: AppliedItem) =>
  operation || stepProposal ? undefined : TASK_KINDS.includes(kind) ? 'task' : HABIT_KINDS.includes(kind) ? 'habit' : undefined;

const name = (value: string) => value.trim().toLowerCase();
const at = (value: string | null) => (value ? Date.parse(value) : null);
/** Key order says nothing about the content. */
const stable = (value: unknown): string => JSON.stringify(value, (_, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? '';

function taskRow(world: UndoWorld, task: Task, action: CommandAction) {
  const asked = new Set((action.addTags ?? []).map(name));
  const listed = task.project_id ? world.projects.find((project) => project.id === task.project_id)?.name ?? task.project_id
    // A list made along with the task is filled in once the server has answered.
    : action.kind === 'add_task' && !task.user_id && !task.parent_task_id && action.list && action.list !== 'inbox' ? action.list : '';
  const repeats = !!task.recurrence_rule;
  return [
    task.id, task.title.trim(), task.notes || '', task.priority, at(task.due_at), !!task.due_at && task.all_day, task.duration_minutes ?? null,
    task.recurrence_rule ?? '', repeats && task.recurrence_mode, repeats && (task.recurrence_local_time ?? '').slice(0, 5),
    task.parent_task_id ?? '', name(listed), task.section_id ?? '',
    // The tags asked for reach the phone at their own pace. Any other is somebody's edit.
    world.taskTags.filter((link) => link.task_id === task.id).map((link) => world.tags.find((tag) => tag.id === link.tag_id)?.name)
      .filter((tag): tag is string => !!tag && !isHiddenTag(tag) && !asked.has(name(tag))).map(name).sort(),
    world.taskExtras(task.id) ?? null,
  ];
}

function look(world: UndoWorld, item: AppliedItem): Look {
  const { action, id } = item;
  if (targetOf(item) === 'task') {
    // The task with every open step below it: 실행 취소 of an addition removes them all.
    const family = new Set([id]);
    for (const top of family) for (const task of world.tasks) if (task.parent_task_id === top) family.add(task.id);
    const rows = world.tasks.filter((task) => family.has(task.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
    return { body: stable(rows.map((task) => taskRow(world, task, action))), kind: world.kinds.get(id) };
  }
  const habit = world.habits.find((row) => row.id === id);
  if (!habit) return { body: 'gone' };
  const logs = world.habitLogs(id);
  const day = action.date && action.date !== 'clear' ? action.date : item.day;
  // Removing a new habit takes its records and its checklist along. A record's own undo touches its day only.
  const records = action.kind === 'add_habit' || action.kind === 'log_habit'
    ? logs?.filter((log) => action.kind === 'add_habit' || log.log_date === day)
      .map((log) => [log.log_date, log.status, log.count]).sort() ?? 'unknown' : null;
  return { body: stable([habit.name, habit.cadence, habit.target_count, !!habit.archived_at, world.habitExtras(id) ?? null, records,
    action.kind === 'add_habit' ? world.habitSteps(id) ?? null : null]) };
}

/** Null when one of the changes cannot be compared; the undo in the toast then has to do. */
export function laterUndo(world: UndoWorld, items: readonly AppliedItem[]): LaterUndo | null {
  if (!items.length || items.some((item) => !targetOf(item) || !item.steps.length)) return null;
  const looks = items.map((item) => ({ item, look: look(world, item) }));
  return looks.some((entry) => entry.look.body.includes('"unknown"')) ? null : { items: looks };
}

/** Undoes what still looks as it was left, newest first. `left`: changed since. `failed`: a step could not run. */
export async function runLaterUndo(world: UndoWorld, undo: LaterUndo) {
  const undone: AppliedItem[] = [], left: AppliedItem[] = [];
  // All of them are compared before the first step runs, because two changes may be about the same task.
  for (const { item, look: before } of undo.items) {
    const now = look(world, item);
    const same = now.body === before.body && (!now.kind || !before.kind || now.kind === before.kind);
    (same ? undone : left).push(item);
  }
  const failed = !await undoBatch(undone.flatMap((item) => item.steps));
  return { undone, left, failed };
}

export interface AppliedPlace { kind: 'task' | 'habit'; id: string; title: string }

/** The tasks and habits to open from the chat, each once. Not one that is finished, archived or gone. */
export function appliedPlaces(world: UndoWorld, items: readonly AppliedItem[], limit = 3): AppliedPlace[] {
  const places = new Map<string, AppliedPlace>();
  for (const item of items) {
    const kind = targetOf(item);
    const title = kind === 'task' ? world.tasks.find((task) => task.id === item.id)?.title
      : kind === 'habit' ? world.habits.find((habit) => habit.id === item.id && !habit.archived_at)?.name : undefined;
    if (kind && title) places.set(item.id, { kind, id: item.id, title });
  }
  return [...places.values()].slice(0, limit);
}
