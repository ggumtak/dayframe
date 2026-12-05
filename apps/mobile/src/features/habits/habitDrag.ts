import { descendantIds } from './deletePlan.ts';
import type { HabitTimeOfDay } from './habitMeta.ts';
import { type HabitPlacementInfo, type PlacedHabit, TIME_GROUP_ORDER } from './layout.ts';

/**
 * Pure row-building, filtered-order merging, and cross-group drop resolution for dragging habits across
 * `아침 · 오후 · 저녁 · 언제든` time groups. Free of React Native so `node --test` verifies every case directly.
 */

export type HabitDragRow<H> =
  | { kind: 'header'; key: string; group: HabitTimeOfDay }
  | { kind: 'habit'; key: string; entry: PlacedHabit<H> };

export interface HabitDropPlan {
  habitId: string;
  prevGroup: HabitTimeOfDay;
  targetGroup: HabitTimeOfDay;
  groupChanged: boolean;
  brokeChain: boolean;
  previousAfter: string | undefined;
  previousTimeOfDay: HabitTimeOfDay | undefined;
  nextOrder: string[];
  nextMetaPatch: { timeOfDay: HabitTimeOfDay; after: undefined } | null;
}

/** Whether a row in a cross-group sortable habit list can be picked up and dragged (headers stay fixed). */
export function isDraggableHabitRow<H>(
  row: HabitDragRow<H>,
): row is Extract<HabitDragRow<H>, { kind: 'habit' }> {
  return row.kind === 'habit';
}

/**
 * Builds the flat list of rows passed to `SortableList`:
 * - Filters `placed` through `shown`.
 * - When `options?.showAllGroups` is true or any kept habit is outside `언제든` (`timed`), emits all four
 *   `TIME_GROUP_ORDER` headers (including empty groups) followed by each group's habits so any habit can be dragged
 *   directly into any time group.
 * - Otherwise emits only the habit rows without headers for plain reordering.
 */
export function buildSortableHabitRows<H extends { id: string }>(
  placed: readonly PlacedHabit<H>[],
  shown: (habit: H) => boolean,
  options?: { showAllGroups?: boolean },
): { rows: HabitDragRow<H>[]; timed: boolean } {
  const kept = placed.filter((entry) => shown(entry.habit));
  const timed = kept.some((entry) => entry.group !== 'anytime');

  if (options?.showAllGroups || timed) {
    const rows: HabitDragRow<H>[] = [];
    for (const group of TIME_GROUP_ORDER) {
      rows.push({ kind: 'header', key: `header:${group}`, group });
      for (const entry of kept) {
        if (entry.group === group) {
          rows.push({ kind: 'habit', key: `habit:${entry.habit.id}`, entry });
        }
      }
    }
    return { rows, timed };
  }

  return {
    rows: kept.map((entry) => ({ kind: 'habit', key: `habit:${entry.habit.id}`, entry })),
    timed,
  };
}

/**
 * Merges a reordered visible subset (`visibleAfter`) back into the saved habit order while keeping hidden or
 * filtered-out habits (such as rest-day habits while viewing work-day habits) in their exact relative slots.
 */
export function mergeHabitOrder(
  previousOrder: readonly string[],
  visibleBefore: readonly string[],
  visibleAfter: readonly string[],
  allLiveIds: readonly string[],
): string[] {
  const base: string[] = [];
  const seen = new Set<string>();
  for (const id of previousOrder) {
    if (!seen.has(id)) {
      seen.add(id);
      base.push(id);
    }
  }
  for (const id of allLiveIds) {
    if (!seen.has(id)) {
      seen.add(id);
      base.push(id);
    }
  }

  const afterUnique: string[] = [];
  const afterSeen = new Set<string>();
  for (const id of visibleAfter) {
    if (!afterSeen.has(id)) {
      afterSeen.add(id);
      afterUnique.push(id);
    }
  }

  const replaceSet = new Set<string>([...visibleBefore, ...afterUnique]);
  const result: string[] = [];
  let cursor = 0;
  for (const id of base) {
    if (replaceSet.has(id)) {
      if (cursor < afterUnique.length) {
        result.push(afterUnique[cursor++]);
      }
    } else {
      result.push(id);
    }
  }
  while (cursor < afterUnique.length) {
    result.push(afterUnique[cursor++]);
  }
  return result;
}

/**
 * Resolves a drop in a unified cross-group habit `SortableList` into the exact metadata patch (time-group change and/or
 * broken start-after chain) and merged `habitOrder` needed to commit or undo the move.
 */
export function resolveHabitDrop<H extends { id: string }>(
  nextRows: readonly HabitDragRow<H>[],
  moved: HabitDragRow<H>,
  meta: Readonly<Record<string, HabitPlacementInfo | undefined>>,
  prevVisibleHabitIds: readonly string[],
  previousOrder: readonly string[],
  allLiveIds: readonly string[],
): HabitDropPlan | null {
  if (moved.kind !== 'habit') return null;

  const habitId = moved.entry.habit.id;
  const movedIndex = nextRows.findIndex((row) => row.kind === 'habit' && row.entry.habit.id === habitId);
  if (movedIndex === -1) return null;

  let headerIndex = -1;
  let targetGroup: HabitTimeOfDay = moved.entry.group;
  for (let i = movedIndex - 1; i >= 0; i--) {
    const row = nextRows[i];
    if (row.kind === 'header') {
      headerIndex = i;
      targetGroup = row.group;
      break;
    }
  }

  const prevGroup = moved.entry.group;
  const groupChanged = targetGroup !== prevGroup;
  const info = meta[habitId];

  let brokeChain = false;
  if (groupChanged && info?.after) {
    brokeChain = true;
  } else if (!groupChanged && moved.entry.parent) {
    const groupEnd = headerIndex === -1
      ? nextRows.length
      : (() => {
        for (let i = headerIndex + 1; i < nextRows.length; i++) {
          if (nextRows[i].kind === 'header') return i;
        }
        return nextRows.length;
      })();
    const groupHabits: PlacedHabit<H>[] = [];
    for (let i = headerIndex + 1; i < groupEnd; i++) {
      const row = nextRows[i];
      if (row.kind === 'habit') groupHabits.push(row.entry);
    }

    const parentId = moved.entry.parent;
    const parentIndex = groupHabits.findIndex((entry) => entry.habit.id === parentId);
    const movedInGroup = groupHabits.findIndex((entry) => entry.habit.id === habitId);
    const parentDesc = new Set(descendantIds(parentId, meta));
    const stillUnderParent = parentIndex !== -1
      && movedInGroup > parentIndex
      && groupHabits.slice(parentIndex + 1, movedInGroup).every((entry) => parentDesc.has(entry.habit.id));
    if (!stillUnderParent) brokeChain = true;
  }

  const nextVisibleHabitIds = nextRows
    .filter(isDraggableHabitRow)
    .map((row) => row.entry.habit.id);
  const nextOrder = mergeHabitOrder(previousOrder, prevVisibleHabitIds, nextVisibleHabitIds, allLiveIds);

  return {
    habitId,
    prevGroup,
    targetGroup,
    groupChanged,
    brokeChain,
    previousAfter: info?.after,
    previousTimeOfDay: info?.timeOfDay,
    nextOrder,
    nextMetaPatch: groupChanged || brokeChain ? { timeOfDay: targetGroup, after: undefined } : null,
  };
}
