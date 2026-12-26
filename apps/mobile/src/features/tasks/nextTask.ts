import { Temporal } from '@js-temporal/polyfill';

import { dueBucket } from '../../lib/dayMath.ts';
import type { Task } from '../../lib/shared.ts';
import type { HabitDayStatus } from '../habits/schedule.ts';

import type { ChainStatus, TaskLinks } from './taskChain.ts';
import { manualRank } from './todayOrder.ts';

type ClockTask = Pick<Task, 'due_at' | 'all_day'> & Partial<Pick<Task, 'duration_minutes'>>;

/** Use absolute instants so an earlier appointment stays elapsed after midnight and across time zones. */
export function taskWindow(task: ClockTask, now: number) {
  if (task.all_day || !task.due_at) return 'untimed';
  const start = Date.parse(task.due_at);
  if (!Number.isFinite(start)) return 'invalid';
  if (now < start) return 'future';
  return now < start + (task.duration_minutes ?? 30) * 60_000 ? 'active' : 'elapsed';
}

export function todayChain(
  tasks: readonly Task[], links: TaskLinks, byId: ReadonlyMap<string, Task>, done: ReadonlySet<string>,
  habits: ReadonlyMap<string, HabitDayStatus>, dayStartHour: number, nowMs: number,
) {
  const chain = new Map<string, ChainStatus>();
  const now = Temporal.Instant.fromEpochMilliseconds(nowMs);
  for (const task of tasks) {
    const link = links[task.id];
    if (!link) continue;
    if (link.kind === 'habit') {
      const status = habits.get(link.id);
      if (status === 'open' || status === 'done') chain.set(task.id, status === 'open' ? 'waiting' : 'ready');
    } else {
      const parent = byId.get(link.id);
      if (!parent && !done.has(link.id)) continue; // deleted or otherwise unrelated
      const waiting = parent && !(parent.recurrence_rule && dueBucket(parent, dayStartHour, now) === 'upcoming');
      chain.set(task.id, waiting ? 'waiting' : 'ready');
    }
  }
  return chain;
}

export function canStartTask(
  task: ClockTask & { id: string },
  { now, chain, evening, hour = new Date(now).getHours(), dayStartHour = 0 }: {
    now: number; chain: ReadonlyMap<string, ChainStatus>; evening: ReadonlySet<string>; hour?: number; dayStartHour?: number;
  },
) {
  if (chain.get(task.id) === 'waiting' || (evening.has(task.id) && hour >= dayStartHour && hour < 18)) return false;
  const window = taskWindow(task, now);
  return window === 'active' || window === 'untimed';
}

/**
 * The rows in the order they can be started: what is marked 지금, what 위에서부터 시작 works through. The order on screen,
 * but a task that waits comes after what it waits for, and stays out while that is not in the list (an open habit).
 */
export function startQueue<T extends { id: string }>(
  rows: readonly T[], links: TaskLinks, chain: ReadonlyMap<string, ChainStatus>,
): T[] {
  const queue: T[] = [];
  const placed = new Set<string>();
  const held = new Map<string, T[]>();
  const place = (row: T) => {
    placed.add(row.id);
    queue.push(row);
    held.get(row.id)?.forEach(place);
  };
  for (const row of rows) {
    const after = chain.get(row.id) === 'waiting' ? links[row.id]?.id : undefined;
    if (!after || placed.has(after)) place(row);
    else held.set(after, [...(held.get(after) ?? []), row]);
  }
  return queue;
}

/** A single startable queue for 할 일, 하루 한눈에 and 집중. No time filter, screen width or grouping
 * can change its first task. Leave the source list and the owner's explicit order untouched. */
export function nextTasks(
  due: readonly Task[], prefs: Parameters<typeof canStartTask>[1] & {
    mitIds: readonly string[]; manualOrder?: readonly string[] | null;
  },
) {
  const pinned = new Map(prefs.mitIds.map((id, index) => [id, index]));
  const manual = prefs.manualOrder ? manualRank(prefs.manualOrder) : null;
  const rank = (task: Task) => {
    if (taskWindow(task, prefs.now) === 'active') return -2;
    if (prefs.chain.get(task.id) === 'ready') return -1;
    return pinned.get(task.id) ?? pinned.size;
  };
  return due.filter(task => !task.completed_at && canStartTask(task, prefs)).sort((a, b) =>
    (manual?.(a, b) ?? 0) || rank(a) - rank(b)
    || (rank(a) === -2 ? Date.parse(a.due_at!) - Date.parse(b.due_at!) : 0)
    || a.priority - b.priority || a.position - b.position || a.id.localeCompare(b.id));
}
