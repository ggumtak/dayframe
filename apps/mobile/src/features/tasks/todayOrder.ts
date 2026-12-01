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
 * The 직접 정렬 order to save after a drop: everything on screen in its displayed order (`visibleIds`), with the slots of
 * the list that was dragged (`droppedIds`) taken by its new order. Tasks no longer on screen are forgotten.
 */
export function orderAfterDrop(visibleIds: readonly string[], droppedIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique = visibleIds.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
  const missing = droppedIds.filter((id) => !seen.has(id));
  return withSectionOrder([...unique, ...missing], [...droppedIds]);
}
