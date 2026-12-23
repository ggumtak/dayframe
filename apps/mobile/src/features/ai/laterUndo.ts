import type { Habit, HabitLog, Tag, Task, TaskTag } from '../../lib/shared.ts';
import { withDescendants } from '../../data/taskTree.ts';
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
  /** The open ones, a pending delete's included. */
  tasks: readonly Task[];
  /** Undefined when this phone has not read them. */
  completed: readonly Task[] | undefined;
  /** When this phone checked a task off, for when `completed` has not been read. */
  checkedAt: (id: string) => string | undefined;
  /** Hidden while its delete can still be undone. */
  hidden: (id: string) => boolean;
  projects: readonly { id: string; name: string }[];
  sections: readonly { id: string }[];
  tags: readonly Tag[];
  taskTags: readonly TaskTag[];
  /** Known kinds only (see projectKinds). */
  kinds: ReadonlyMap<string, TaskKind>;
  /** 오늘의 핵심, 오늘 저녁, the reminder, the app, the 뽀모도로 plan and what comes before it, per task. */
  taskExtras: (id: string) => unknown;
  habits: readonly Habit[];
  /** Undefined when this phone has not read the habit's records. */
  habitLogs: (id: string) => readonly HabitLog[] | undefined;
  /** Its settings on this phone, and the reminder. */
  habitExtras: (id: string) => unknown;
  habitSteps: (id: string) => unknown;
  /** Focus records lose their task or habit when it is deleted. */
  focus: readonly { task_id: string | null; habit_id: string | null }[];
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
/** One task: how it reads, and since when it is finished. */
interface TaskState { body?: string; doneAt?: number }
interface Look {
  /** Every task the undo writes or deletes. */
  tasks: Map<string, TaskState | 'gone'>;
  /** Those the change made. The undo deletes them, and the server deletes everything below them. */
  made: string[];
  kind?: TaskKind;
  habit?: string;
  /** Deleting one of these leaves the undo nothing to put the task back into. The server would refuse all of it. */
  needs: { projects: string[]; sections: string[]; tags: string[] };
}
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
    // A finished task drops out of 오늘의 핵심 and its alarm by itself.
    task.completed_at ? null : world.taskExtras(task.id) ?? null,
  ];
}

const everyTask = (world: UndoWorld) => [...world.tasks, ...world.completed ?? []];

function taskState(world: UndoWorld, id: string, action: CommandAction): TaskState | 'gone' {
  if (world.hidden(id)) return 'gone';
  const task = everyTask(world).find((row) => row.id === id);
  if (task) return { body: stable(taskRow(world, task, action)), ...(task.completed_at ? { doneAt: Date.parse(task.completed_at) } : {}) };
  const checked = world.completed ? undefined : world.checkedAt(id);
  return checked ? { doneAt: Date.parse(checked) } : 'gone';
}

function habitLook(world: UndoWorld, { action, id, day: made }: AppliedItem) {
  const habit = world.habits.find((row) => row.id === id);
  if (!habit) return 'gone';
  const isNew = action.kind === 'add_habit', day = action.date && action.date !== 'clear' ? action.date : made;
  // Removing a new habit takes its records and its checklist along. A record's own undo touches its day only.
  const records = isNew || action.kind === 'log_habit'
    ? world.habitLogs(id)?.filter((log) => isNew || log.log_date === day)
      .map((log) => [log.log_date, log.status, log.count]).sort() ?? 'unknown' : null;
  return stable([habit.name, habit.cadence, habit.target_count, !!habit.archived_at, world.habitExtras(id) ?? null, records,
    isNew ? [world.habitSteps(id) ?? null, world.focus.some((session) => session.habit_id === id)] : null]);
}

/** `before`: the open tasks as they were when the change was made. */
function look(world: UndoWorld, item: AppliedItem, before: ReadonlyMap<string, Task>): Look {
  const { action, id } = item;
  const nothing = { projects: [], sections: [], tags: [] };
  if (targetOf(item) === 'habit') return { tasks: new Map(), made: [], habit: habitLook(world, item), needs: nothing };
  const all = everyTask(world);
  const fresh = () => world.tasks.filter((task) => withDescendants(all, id).has(task.id) && !before.has(task.id)).map((task) => task.id);
  const made = action.kind === 'add_task' ? [...withDescendants(world.tasks, id)]
    : action.kind === 'update_task' && action.subtasks?.length ? fresh() : [];
  // A completion takes the open steps along, and a repeating task opens its finished ones again.
  const carried = action.kind === 'complete_task'
    ? [...withDescendants([...before.values(), ...world.completed ?? []], id)].filter((step) => before.has(step)).concat(fresh()) : [];
  const old = action.kind === 'update_task' ? before.get(id) : undefined;
  const moved = old && !old.parent_task_id && (action.list != null || action.projectId != null || action.sectionId != null);
  const tagged = new Set([...action.addTags ?? [], ...action.removeTags ?? []].map(name));
  return {
    tasks: new Map([id, ...made, ...carried].map((task) => [task, taskState(world, task, action)])), made, kind: world.kinds.get(id),
    needs: {
      projects: moved && old.project_id ? [old.project_id] : [], sections: moved && old.section_id ? [old.section_id] : [],
      tags: old ? world.tags.filter((tag) => tagged.has(name(tag.name))).map((tag) => tag.id) : [],
    },
  };
}

/** Null when one of the changes cannot be compared; the undo in the toast then has to do. */
export function laterUndo(world: UndoWorld, items: readonly AppliedItem[], before: ReadonlyMap<string, Task> = new Map()): LaterUndo | null {
  if (!items.length || items.some((item) => !targetOf(item) || !item.steps.length)) return null;
  const looks = items.map((item) => ({ item, look: look(world, item, before) }));
  return looks.some(({ look: { habit, tasks } }) => habit?.includes('"unknown"') || [...tasks.values()].includes('gone')) ? null : { items: looks };
}

/** Whether the undo deletes something. Only the server knows what another device has added to it. */
export const undoDeletes = (undo: LaterUndo) => undo.items.some(({ item, look: { made } }) => made.length > 0 || item.action.kind === 'add_habit');

/** What the undo reads anew from the server first. */
export const undoReads = (undo: LaterUndo) => ({
  tasks: undo.items.some(({ item }) => targetOf(item) === 'task'),
  habits: [...new Set(undo.items.filter(({ item }) => targetOf(item) === 'habit').map(({ item }) => item.id))],
});

function unchanged(world: UndoWorld, item: AppliedItem, before: Look) {
  if (before.habit !== undefined) return habitLook(world, item) === before.habit;
  const kind = world.kinds.get(item.id), { needs, made, tasks } = before;
  if (kind && before.kind && kind !== before.kind) return false;
  const kept = (ids: string[], rows: readonly { id: string }[]) => ids.every((id) => rows.some((row) => row.id === id));
  if (!kept(needs.projects, world.projects) || !kept(needs.sections, world.sections) || !kept(needs.tags, world.tags)) return false;
  for (const [id, was] of tasks) {
    const now = taskState(world, id, item.action);
    if (was === 'gone' || now === 'gone' || (was.doneAt === undefined) !== (now.doneAt === undefined)) return false;
    // The server never saves a later time than the phone sent, so a later one is another completion.
    if (now.doneAt! > was.doneAt!) return false;
    if (was.body !== undefined && now.body !== undefined && was.body !== now.body) return false;
  }
  if (!made.length) return true;
  // A step added below a new task goes with it, finished or not, and also below a finished one.
  return world.completed !== undefined && !world.focus.some((session) => session.task_id && made.includes(session.task_id))
    && made.every((id) => [...withDescendants(everyTask(world), id)].every((step) => tasks.has(step)));
}

/** Undoes what still looks as it was left, newest first. `left`: changed since. `failed`: a step could not run. */
export async function runLaterUndo(world: UndoWorld, undo: LaterUndo) {
  const same: AppliedItem[] = [], left: AppliedItem[] = [], undone: AppliedItem[] = [], failed: AppliedItem[] = [];
  // All of them are compared before the first step runs, because two changes may be about the same task.
  for (const { item, look: before } of undo.items) (unchanged(world, item, before) ? same : left).push(item);
  for (const item of same.reverse()) (await undoBatch(item.steps) ? undone : failed).unshift(item);
  return { undone, left, failed };
}

export interface AppliedPlace { kind: 'task' | 'habit'; id: string; title: string }

/** The tasks and habits to open from the chat, each once. Not one that is finished, archived or gone. */
export function appliedPlaces(world: UndoWorld, items: readonly AppliedItem[], limit = 3): AppliedPlace[] {
  const places = new Map<string, AppliedPlace>();
  for (const item of items) {
    const kind = targetOf(item);
    const title = kind === 'task' ? world.tasks.find((task) => task.id === item.id && !world.hidden(task.id))?.title
      : kind === 'habit' ? world.habits.find((habit) => habit.id === item.id && !habit.archived_at)?.name : undefined;
    if (kind && title) places.set(item.id, { kind, id: item.id, title });
  }
  return [...places.values()].slice(0, limit);
}
