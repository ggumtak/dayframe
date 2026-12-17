import type { Priority } from '@/lib/shared';

import { shownLinks, WAKE } from './chain.ts';

export function habitPriority(meta?: { priority?: unknown }): Priority {
  const value = meta?.priority;
  return value === 1 || value === 2 || value === 3 ? value : 4;
}

export type HabitPriorityMap = Readonly<Record<string, { priority?: unknown; after?: string } | undefined>>;

/** The input is already in display order. Keep each visible chain together, at the
 * priority of its highest step, including across a hidden intermediate step. */
export function habitRanks(habits: readonly { id: string }[], meta: HabitPriorityMap) {
  const ids = habits.map(habit => habit.id);
  const links = shownLinks(ids, meta);
  const ranks = new Map(ids.map(id => [id, habitPriority(meta[id])]));
  for (const id of [...ids].reverse()) {
    const parent = links[id].after;
    if (parent && parent !== WAKE && ranks.get(parent)! > ranks.get(id)!) ranks.set(parent, ranks.get(id)!);
  }
  for (const id of ids) {
    const parent = links[id].after;
    if (parent && parent !== WAKE) ranks.set(id, ranks.get(parent)!);
  }
  return ranks;
}

export function priorityHabits<H extends { id: string }>(habits: H[], meta: HabitPriorityMap, manual = false): H[] {
  if (manual || !habits.some(h => habitPriority(meta[h.id]) < 4)) return habits;
  const ranks = habitRanks(habits, meta);
  return [...habits].sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!);
}

/** Keep a late high-priority step visible even in manual order or a long chain. */
export function habitFoldSize(habits: readonly { priority: Priority }[], columns: number) {
  let size = columns;
  habits.forEach((habit, i) => {
    if (habit.priority === 1) size = Math.max(size, i + 1);
  });
  return size;
}
