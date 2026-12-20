import { type HabitPriorityMap, habitRanks } from '../habits/priority.ts';
import { afterParents, type TaskLinks } from './taskChain.ts';

// The order of 오늘's single task list, kept free of React Native so node:test can check it.

/** A drop only replaces the slots belonging to its visible section. */
export function withSectionOrder(allIds: string[], ordered: string[]): string[] {
  const section = new Set(ordered);
  let index = 0;
  return allIds.map(id => section.has(id) ? ordered[index++] : id);
}

export function manualRank(ids: readonly string[]) {
  const ranks = new Map(ids.map((id, index) => [id, index]));
  return (a: { id: string }, b: { id: string }) =>
    (ranks.get(a.id) ?? ids.length) - (ranks.get(b.id) ?? ids.length);
}

export interface TodayArrangement {
  /** Pinned 오늘의 핵심 (MIT), in pin order. A task both pinned and marked 저녁 counts as pinned. */
  mitIds: readonly string[];
  /** Marked 오늘 저녁. */
  eveningIds: readonly string[];
  /** Start conditions: a task that follows another one of the list sits right after it (automatic sorts only). */
  links: TaskLinks;
  /**
   * The saved 직접 정렬 order, or null for an automatic sort (일정순, 추천순, 우선순위순). With an order the rows keep it
   * exactly, wherever the pinned and 저녁 tasks were dropped; tasks it does not know yet follow, arranged automatically.
   */
  manualIds: readonly string[] | null;
}

/** Automatic placement: pinned tasks first (in pin order), then the rest as sorted (followers after what they follow), 저녁 last. */
function arrangeAutomatically<T extends { id: string }>(rows: readonly T[], { mitIds, eveningIds, links }: TodayArrangement): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const pinned: T[] = [];
  const pinnedIds = new Set<string>();
  for (const id of mitIds) {
    const row = byId.get(id);
    if (!row || pinnedIds.has(id)) continue;
    pinnedIds.add(id);
    pinned.push(row);
  }
  const evening = new Set(eveningIds);
  const day: T[] = [];
  const later: T[] = [];
  for (const row of rows) {
    if (pinnedIds.has(row.id)) continue;
    (evening.has(row.id) ? later : day).push(row);
  }
  return [...pinned, ...afterParents(day, links), ...later];
}

/**
 * 오늘's tasks as one list (`due` comes already sorted by the chosen sort). Automatic sorts put the pinned MITs first
 * and 저녁 last; once the owner has dragged (`manualIds`), the dropped order is kept as it is.
 */
export function arrangeToday<T extends { id: string }>(due: readonly T[], arrangement: TodayArrangement): T[] {
  const { manualIds } = arrangement;
  if (!manualIds) return arrangeAutomatically(due, arrangement);
  const ranks = new Map(manualIds.map((id, index) => [id, index]));
  const known = due.filter((row) => ranks.has(row.id)).sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!);
  const fresh = due.filter((row) => !ranks.has(row.id));
  return fresh.length ? [...known, ...arrangeAutomatically(fresh, arrangement)] : known;
}

/**
 * Surface one real row in the default schedule. Never orphan a linked chain, re-rank a
 * manual sort, or move explicit morning/evening priorities. Keep all other slots stable.
 */
export function leadSchedule<T extends { id: string }>(ordered: T[], next: T | null, options: TodayArrangement): T[] {
  if (!next || options.manualIds || options.mitIds.some(id => ordered.some(row => row.id === id))
    || options.eveningIds.includes(next.id) || options.links[next.id]
    || Object.values(options.links).some(link => link?.kind === 'task' && link.id === next.id)) return ordered;
  const index = ordered.findIndex(row => row.id === next.id);
  if (index < 1) return ordered;
  return [ordered[index], ...ordered.slice(0, index), ...ordered.slice(index + 1)];
}

/**
 * The saved 직접 정렬 order holds keys: a task's own id (as it always has, so orders saved before habits joined the list
 * still read the same, and an older build reading a newer order still finds its tasks) or `habit:<id>` for a habit shown
 * as a row of the list.
 */
export const HABIT_KEY_PREFIX = 'habit:';
export const habitKey = (habitId: string) => HABIT_KEY_PREFIX + habitId;
export const isHabitKey = (key: string) => key.startsWith(HABIT_KEY_PREFIX);

/**
 * The 직접 정렬 order to save after a drop: everything on screen in its displayed order (`visibleIds`), with the slots of
 * the list that was dragged (`droppedIds`) taken by its new order. Keys of the `previous` order that are not on screen
 * keep their place, right after the key they followed there: habits (not scheduled for the day shown, skipped) and the
 * tasks `kept` says still exist (open tasks of other days: one order serves every day 할 일 shows, so a drop on
 * tomorrow must not wipe today's). Tasks that are gone (completed, deleted) are forgotten, so the order stays small.
 */
export function orderAfterDrop(
  visibleIds: readonly string[], droppedIds: readonly string[], previous: readonly string[] = [],
  kept: (key: string) => boolean = () => false,
): string[] {
  const seen = new Set<string>();
  const unique = visibleIds.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
  const missing = droppedIds.filter((id) => !seen.has(id));
  const next = withSectionOrder([...unique, ...missing], [...droppedIds]);
  const present = new Set(next);
  let anchor: string | null = null;
  const after = new Map<string | null, string[]>();
  for (const key of previous) {
    if (present.has(key)) {
      anchor = key;
    } else if (isHabitKey(key) || kept(key)) {
      after.set(anchor, [...(after.get(anchor) ?? []), key]);
      present.add(key);
    }
  }
  if (!after.size) return next;
  return [...(after.get(null) ?? []), ...next.flatMap((key) => [key, ...(after.get(key) ?? [])])];
}

/**
 * Repositions `movingKey` (and any `subtreeKeys` that follow it) inside a saved 직접 정렬 `order`.
 * - When `afterKey` is provided and present in `order`, pulls `[movingKey, ...subtreeKeys]` out of their old slot
 *   and places them immediately after `afterKey`.
 * - When `afterKey` is `null` (or absent from `order`), removes `[movingKey, ...subtreeKeys]` from stale slots so
 *   automatic ordering can place them cleanly instead of trapping them behind an old routine.
 */
export function repositionInTodayOrder(
  order: readonly string[],
  movingKey: string,
  afterKey: string | null,
  subtreeKeys: readonly string[] = [],
): string[] {
  if (!order.length) return [];
  const block: string[] = [];
  const blockSet = new Set<string>();
  for (const key of [movingKey, ...subtreeKeys]) {
    if (!key || key === afterKey || blockSet.has(key)) continue;
    blockSet.add(key);
    block.push(key);
  }
  if (!block.length) return [...order];
  const remaining = order.filter((key) => !blockSet.has(key));
  if (afterKey) {
    const afterIndex = remaining.indexOf(afterKey);
    if (afterIndex !== -1) {
      return [...remaining.slice(0, afterIndex + 1), ...block, ...remaining.slice(afterIndex + 1)];
    }
  }
  return remaining;
}

/**
 * Updates the relative order of `habit:<id>` slots inside a saved 직접 정렬 `order` to match `orderedHabitIds`
 * (습관 순서), keeping tasks and habits outside `orderedHabitIds` in their current slots.
 */
export function syncHabitsInTodayOrder(order: readonly string[], orderedHabitIds: readonly string[]): string[] {
  if (!order.length || !orderedHabitIds.length) return [...order];
  const inOrder = new Set(order);
  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  for (const id of orderedHabitIds) {
    const key = habitKey(id);
    if (inOrder.has(key) && !seen.has(key)) {
      seen.add(key);
      orderedKeys.push(key);
    }
  }
  if (orderedKeys.length < 2) return [...order];
  return withSectionOrder([...order], orderedKeys);
}

/** One row of 오늘's list: a task, or a habit shown as a list row (오늘 화면 습관 표시 = 할 일 목록). */
export type TodayEntry<T extends { id: string }, H extends { id: string }> =
  | { kind: 'task'; key: string; task: T }
  | { kind: 'habit'; key: string; habit: H };

function buildAutoEntries<T extends { id: string }, H extends { id: string }>(
  tasks: readonly T[], habits: readonly H[], links?: TaskLinks,
): TodayEntry<T, H>[] {
  if (!links || !habits.length || !tasks.length) {
    return [
      ...tasks.map((task) => ({ kind: 'task' as const, key: task.id, task })),
      ...habits.map((habit) => ({ kind: 'habit' as const, key: habitKey(habit.id), habit })),
    ];
  }
  const habitIds = new Set(habits.map((habit) => habit.id));
  const taskIds = new Set(tasks.map((task) => task.id));
  const attachedToHabit = new Set<string>();
  for (const task of tasks) {
    const seen = new Set<string>([task.id]);
    let link = links[task.id];
    while (link) {
      if (link.kind === 'habit') {
        if (habitIds.has(link.id)) attachedToHabit.add(task.id);
        break;
      }
      if (!taskIds.has(link.id) || seen.has(link.id)) break;
      seen.add(link.id);
      link = links[link.id];
    }
  }
  if (!attachedToHabit.size) {
    return [
      ...tasks.map((task) => ({ kind: 'task' as const, key: task.id, task })),
      ...habits.map((habit) => ({ kind: 'habit' as const, key: habitKey(habit.id), habit })),
    ];
  }
  const habitChildren = new Map<string, T[]>();
  const taskChildren = new Map<string, T[]>();
  const standalone: TodayEntry<T, H>[] = [];
  for (const task of tasks) {
    if (!attachedToHabit.has(task.id)) {
      standalone.push({ kind: 'task', key: task.id, task });
      continue;
    }
    const link = links[task.id]!;
    if (link.kind === 'habit') {
      const list = habitChildren.get(link.id) ?? [];
      list.push(task);
      habitChildren.set(link.id, list);
    } else {
      const list = taskChildren.get(link.id) ?? [];
      list.push(task);
      taskChildren.set(link.id, list);
    }
  }
  const placed = new Set<string>();
  const result: TodayEntry<T, H>[] = [...standalone];
  const emitTask = (task: T) => {
    if (placed.has(task.id)) return;
    placed.add(task.id);
    result.push({ kind: 'task', key: task.id, task });
    for (const child of taskChildren.get(task.id) ?? []) emitTask(child);
  };
  for (const habit of habits) {
    result.push({ kind: 'habit', key: habitKey(habit.id), habit });
    for (const child of habitChildren.get(habit.id) ?? []) emitTask(child);
  }
  return result;
}

/**
 * 오늘's tasks (already arranged by `arrangeToday`) and its habit rows as one list of entries. Automatic sorts keep the
 * habits after the tasks, in the habits' own order (with tasks linked to a listed habit placed directly after it when
 * `links` is given). In 직접 정렬 (`manualKeys`) every row the saved order knows takes its saved place, tasks and habits
 * interleaved freely; rows it does not know yet follow, tasks first as arranged, then habits. The order is a list of
 * keys, not dates, so the same rule serves any day the list is shown for.
 */
export function arrangeTodayEntries<T extends { id: string }, H extends { id: string }>(
  tasks: readonly T[], habits: readonly H[], manualKeys: readonly string[] | null, links?: TaskLinks,
): TodayEntry<T, H>[] {
  const entries = buildAutoEntries(tasks, habits, manualKeys ? undefined : links);
  if (!manualKeys) return entries;
  const ranks = new Map(manualKeys.map((key, index) => [key, index]));
  const known = entries.filter((entry) => ranks.has(entry.key)).sort((a, b) => ranks.get(a.key)! - ranks.get(b.key)!);
  return known.length === entries.length ? known : [...known, ...entries.filter((entry) => !ranks.has(entry.key))];
}

/** Merge priority-sorted habit chains into the existing task order. Attached tasks
 * travel with their habit. Never disturb a manual order, MITs or evening placement. */
export function priorityEntries<T extends { id: string; priority: number }, H extends { id: string }>(
  entries: TodayEntry<T, H>[], meta: HabitPriorityMap, arrangement: TodayArrangement,
) {
  if (arrangement.manualIds) return entries;
  const first = entries.findIndex(entry => entry.kind === 'habit');
  if (first < 0) return entries;
  const ranks = habitRanks(entries.flatMap(entry => entry.kind === 'habit' ? [entry.habit] : []), meta);
  if (![...ranks.values()].some(rank => rank < 4)) return entries;
  const result: TodayEntry<T, H>[] = [];
  const placed = new Set<string>();
  let task = 0;
  for (let i = first; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.kind === 'habit') {
      const rank = ranks.get(entry.habit.id)!;
      while (task < first) {
        const row = entries[task];
        const link = arrangement.links[row.key];
        if (row.kind === 'task' && !arrangement.mitIds.includes(row.key)
          && (arrangement.eveningIds.includes(row.key) || row.task.priority > rank)
          && !(link?.kind === 'task' && placed.has(link.id))) break;
        result.push(row);
        placed.add(row.key);
        task++;
      }
    }
    result.push(entry);
  }
  return result.concat(entries.slice(task, first));
}

export function partitionKinds<T extends { id: string; due_at: string | null; all_day: boolean; position: number }>(
  rows: T[], checkIds: ReadonlySet<string>,
) {
  const checks = rows.filter(t => checkIds.has(t.id));
  checks.sort((a, b) => {
    const time = (t: T) => t.all_day || !t.due_at ? Infinity : Date.parse(t.due_at);
    return time(a) - time(b) || a.position - b.position || a.id.localeCompare(b.id);
  });
  return { checks, focus: checks.length ? rows.filter(t => !checkIds.has(t.id)) : rows };
}

/** The expanded run preview for analysis views must not inherit priority, MIT or smart ranking. */
export function focusOrder<T extends { id: string }>(rows: T[], compare: (a: T, b: T) => number,
  links: TaskLinks, manualIds: readonly string[] | null) {
  return arrangeToday([...rows].sort(compare), { mitIds: [], eveningIds: [], links, manualIds });
}
