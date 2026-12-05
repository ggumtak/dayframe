import assert from 'node:assert/strict';
import { test } from 'node:test';

import { moveItem } from '../../components/sortableLogic.ts';
import { habitApplies } from '../dayType/model.ts';
import { WAKE } from './chain.ts';
import {
  buildSortableHabitRows, type HabitDragRow, isDraggableHabitRow, mergeHabitOrder, resolveHabitDrop,
} from './habitDrag.ts';
import { type HabitPlacementInfo, placeHabits } from './layout.ts';
import { orderByIds } from './order.ts';

interface TestHabit {
  id: string;
  name: string;
  days?: 'work' | 'rest';
}

const makeHabit = (id: string, days?: 'work' | 'rest'): TestHabit => ({ id, name: id, days });

const visibleIds = (rows: readonly HabitDragRow<TestHabit>[]) =>
  rows.filter(isDraggableHabitRow).map((row) => row.entry.habit.id);

test('buildSortableHabitRows emits all 4 headers when timed or showAllGroups is set, and flat rows otherwise', () => {
  const habits = [makeHabit('a'), makeHabit('b')];
  const anytimeMeta: Record<string, HabitPlacementInfo> = {};
  const placedAnytime = placeHabits(habits, (id) => anytimeMeta[id]);

  const flat = buildSortableHabitRows(placedAnytime, () => true);
  assert.equal(flat.timed, false);
  assert.deepEqual(flat.rows.map((row) => row.key), ['habit:a', 'habit:b']);
  assert.equal(flat.rows.every(isDraggableHabitRow), true);

  const forced = buildSortableHabitRows(placedAnytime, () => true, { showAllGroups: true });
  assert.equal(forced.timed, false);
  assert.deepEqual(
    forced.rows.map((row) => row.key),
    ['header:morning', 'header:afternoon', 'header:evening', 'header:anytime', 'habit:a', 'habit:b'],
  );
  assert.deepEqual(forced.rows.map(isDraggableHabitRow), [false, false, false, false, true, true]);

  const timedMeta: Record<string, HabitPlacementInfo> = { a: { timeOfDay: 'morning' }, b: { timeOfDay: 'evening' } };
  const placedTimed = placeHabits(habits, (id) => timedMeta[id]);
  const grouped = buildSortableHabitRows(placedTimed, () => true);
  assert.equal(grouped.timed, true);
  assert.deepEqual(
    grouped.rows.map((row) => row.key),
    ['header:morning', 'habit:a', 'header:afternoon', 'header:evening', 'habit:b', 'header:anytime'],
  );
});

test('mergeHabitOrder preserves exact slots of hidden filtered-out habits and handles edge cases', () => {
  const previous = ['w1', 'r1', 'w2', 'r2', 'w3'];
  const merged = mergeHabitOrder(previous, ['w1', 'w2', 'w3'], ['w3', 'w1', 'w2'], previous);
  assert.deepEqual(merged, ['w3', 'r1', 'w1', 'r2', 'w2']);

  // Deduplicates stale previousOrder and appends newly created live habits.
  assert.deepEqual(
    mergeHabitOrder(['w1', 'w1', 'r1'], ['w1', 'w2'], ['w2', 'w1'], ['w1', 'r1', 'w2']),
    ['w2', 'r1', 'w1'],
  );

  // Gracefully handles fewer or extra visibleAfter items without producing undefined or duplicates.
  assert.deepEqual(mergeHabitOrder(['a', 'b', 'c'], ['a', 'c'], ['c'], ['a', 'b', 'c']), ['c', 'b']);
  assert.deepEqual(mergeHabitOrder(['a', 'b'], ['a'], ['a', 'x'], ['a', 'b']), ['a', 'b', 'x']);
});

test('resolveHabitDrop returns null for header rows or missing moved rows', () => {
  const habits = [makeHabit('a')];
  const meta: Record<string, HabitPlacementInfo> = { a: { timeOfDay: 'morning' } };
  const placed = placeHabits(habits, (id) => meta[id]);
  const { rows } = buildSortableHabitRows(placed, () => true, { showAllGroups: true });

  assert.equal(resolveHabitDrop(rows, rows[0], meta, ['a'], ['a'], ['a']), null);
  const ghost: HabitDragRow<TestHabit> = { kind: 'habit', key: 'habit:ghost', entry: { habit: makeHabit('ghost'), group: 'morning' } };
  assert.equal(resolveHabitDrop(rows, ghost, meta, ['a'], ['a'], ['a']), null);
});

test('reordering within the same group preserves timeOfDay and after metadata', () => {
  const habits = [makeHabit('m1'), makeHabit('m2'), makeHabit('e1')];
  const meta: Record<string, HabitPlacementInfo> = {
    m1: { timeOfDay: 'morning', after: WAKE },
    m2: { timeOfDay: 'morning', after: WAKE },
    e1: { timeOfDay: 'evening' },
  };
  const placed = placeHabits(habits, (id) => meta[id]);
  const { rows } = buildSortableHabitRows(placed, () => true, { showAllGroups: true });
  // [0:H:morning, 1:m1, 2:m2, 3:H:afternoon, 4:H:evening, 5:e1, 6:H:anytime]
  const nextRows = moveItem(rows, 2, 1);
  const plan = resolveHabitDrop(nextRows, rows[2], meta, visibleIds(rows), ['m1', 'm2', 'e1'], ['m1', 'm2', 'e1']);

  assert.ok(plan);
  assert.equal(plan.habitId, 'm2');
  assert.equal(plan.prevGroup, 'morning');
  assert.equal(plan.targetGroup, 'morning');
  assert.equal(plan.groupChanged, false);
  assert.equal(plan.brokeChain, false);
  assert.equal(plan.previousAfter, WAKE);
  assert.equal(plan.nextMetaPatch, null);
  assert.deepEqual(plan.nextOrder, ['m2', 'm1', 'e1']);
});

test('dragging across groups (아침 → 빈 오후, 저녁 → 아침) updates targetGroup and emits nextMetaPatch', () => {
  const habits = [makeHabit('m1'), makeHabit('e1')];
  const meta: Record<string, HabitPlacementInfo> = {
    m1: { timeOfDay: 'morning' },
    e1: { timeOfDay: 'evening' },
  };
  const placed = placeHabits(habits, (id) => meta[id]);
  const { rows } = buildSortableHabitRows(placed, () => true, { showAllGroups: true });
  // [0:H:morning, 1:m1, 2:H:afternoon, 3:H:evening, 4:e1, 5:H:anytime]

  // Drag m1 (index 1) down into empty afternoon (slot 2 -> [H:morning, H:afternoon, m1, H:evening, e1, H:anytime]).
  const intoEmptyAfternoon = moveItem(rows, 1, 2);
  const planDown = resolveHabitDrop(intoEmptyAfternoon, rows[1], meta, visibleIds(rows), ['m1', 'e1'], ['m1', 'e1']);
  assert.ok(planDown);
  assert.equal(planDown.prevGroup, 'morning');
  assert.equal(planDown.targetGroup, 'afternoon');
  assert.equal(planDown.groupChanged, true);
  assert.equal(planDown.brokeChain, false);
  assert.deepEqual(planDown.nextMetaPatch, { timeOfDay: 'afternoon', after: undefined });

  // Drag e1 (index 4) up into morning (slot 1 -> [H:morning, e1, m1, H:afternoon, H:evening, H:anytime]).
  const upToMorning = moveItem(rows, 4, 1);
  const planUp = resolveHabitDrop(upToMorning, rows[4], meta, visibleIds(rows), ['m1', 'e1'], ['m1', 'e1']);
  assert.ok(planUp);
  assert.equal(planUp.prevGroup, 'evening');
  assert.equal(planUp.targetGroup, 'morning');
  assert.equal(planUp.groupChanged, true);
  assert.equal(planUp.brokeChain, false);
  assert.deepEqual(planUp.nextMetaPatch, { timeOfDay: 'morning', after: undefined });
  assert.deepEqual(planUp.nextOrder, ['e1', 'm1']);
});

test('dragging a WAKE (기상 후) habit out of 아침 clears after: WAKE and moves it to targetGroup', () => {
  const habits = [makeHabit('wake1'), makeHabit('a1')];
  const meta: Record<string, HabitPlacementInfo> = {
    wake1: { timeOfDay: 'morning', after: WAKE },
    a1: { timeOfDay: 'afternoon' },
  };
  const placed = placeHabits(habits, (id) => meta[id]);
  const { rows } = buildSortableHabitRows(placed, () => true, { showAllGroups: true });
  // [0:H:morning, 1:wake1, 2:H:afternoon, 3:a1, 4:H:evening, 5:H:anytime]
  const nextRows = moveItem(rows, 1, 3);
  const plan = resolveHabitDrop(nextRows, rows[1], meta, visibleIds(rows), ['wake1', 'a1'], ['wake1', 'a1']);

  assert.ok(plan);
  assert.equal(plan.groupChanged, true);
  assert.equal(plan.brokeChain, true);
  assert.equal(plan.previousAfter, WAKE);
  assert.equal(plan.previousTimeOfDay, 'morning');
  assert.equal(plan.targetGroup, 'afternoon');
  assert.deepEqual(plan.nextMetaPatch, { timeOfDay: 'afternoon', after: undefined });
});

test('chained children preserve chain when reordering under their parent and break cleanly when dragged out', () => {
  const habits = [makeHabit('root'), makeHabit('child1'), makeHabit('child2'), makeHabit('other')];
  const meta: Record<string, HabitPlacementInfo> = {
    root: { timeOfDay: 'morning' },
    child1: { timeOfDay: 'morning', after: 'root' },
    child2: { timeOfDay: 'morning', after: 'root' },
    other: { timeOfDay: 'morning' },
  };
  const placed = placeHabits(habits, (id) => meta[id]);
  const { rows } = buildSortableHabitRows(placed, () => true, { showAllGroups: true });
  // [0:H:morning, 1:root, 2:child1, 3:child2, 4:other, 5:H:afternoon, 6:H:evening, 7:H:anytime]
  const prevVisible = visibleIds(rows);

  // Reorder siblings child2 before child1 under root -> chain preserved.
  const swapSiblings = moveItem(rows, 3, 2);
  const keepPlan = resolveHabitDrop(swapSiblings, rows[3], meta, prevVisible, prevVisible, prevVisible);
  assert.ok(keepPlan);
  assert.equal(keepPlan.groupChanged, false);
  assert.equal(keepPlan.brokeChain, false);
  assert.equal(keepPlan.nextMetaPatch, null);
  assert.deepEqual(keepPlan.nextOrder, ['root', 'child2', 'child1', 'other']);

  // Drag child1 past unrelated `other` -> breaks chain in same group.
  const pastOther = moveItem(rows, 2, 4);
  const breakSameGroup = resolveHabitDrop(pastOther, rows[2], meta, prevVisible, prevVisible, prevVisible);
  assert.ok(breakSameGroup);
  assert.equal(breakSameGroup.groupChanged, false);
  assert.equal(breakSameGroup.brokeChain, true);
  assert.equal(breakSameGroup.previousAfter, 'root');
  assert.deepEqual(breakSameGroup.nextMetaPatch, { timeOfDay: 'morning', after: undefined });

  // Drag child1 above root -> breaks chain in same group.
  const aboveRoot = moveItem(rows, 2, 1);
  const breakAbove = resolveHabitDrop(aboveRoot, rows[2], meta, prevVisible, prevVisible, prevVisible);
  assert.ok(breakAbove);
  assert.equal(breakAbove.brokeChain, true);
  assert.deepEqual(breakAbove.nextMetaPatch, { timeOfDay: 'morning', after: undefined });

  // Drag child1 into evening -> changes group and breaks chain.
  const intoEvening = moveItem(rows, 2, 6);
  const breakCrossGroup = resolveHabitDrop(intoEvening, rows[2], meta, prevVisible, prevVisible, prevVisible);
  assert.ok(breakCrossGroup);
  assert.equal(breakCrossGroup.groupChanged, true);
  assert.equal(breakCrossGroup.brokeChain, true);
  assert.equal(breakCrossGroup.targetGroup, 'evening');
  assert.deepEqual(breakCrossGroup.nextMetaPatch, { timeOfDay: 'evening', after: undefined });
});

test('filtered work-day reorder preserves hidden rest-day habit slots across groups', () => {
  const habits = [
    makeHabit('everyMorning'),
    makeHabit('restMorning', 'rest'),
    makeHabit('workMorning', 'work'),
    makeHabit('restAfternoon', 'rest'),
    makeHabit('workEvening', 'work'),
  ];
  const meta: Record<string, HabitPlacementInfo> = {
    everyMorning: { timeOfDay: 'morning' },
    restMorning: { timeOfDay: 'morning' },
    workMorning: { timeOfDay: 'morning' },
    restAfternoon: { timeOfDay: 'afternoon' },
    workEvening: { timeOfDay: 'evening' },
  };
  const initialOrder = habits.map((h) => h.id);
  const placed = placeHabits(habits, (id) => meta[id]);
  const { rows } = buildSortableHabitRows(
    placed,
    (habit) => habitApplies(habit.days, 'work'),
    { showAllGroups: true },
  );
  // Visible work-day rows:
  // [0:H:morning, 1:everyMorning, 2:workMorning, 3:H:afternoon, 4:H:evening, 5:workEvening, 6:H:anytime]
  assert.deepEqual(visibleIds(rows), ['everyMorning', 'workMorning', 'workEvening']);

  // Drag workEvening (index 5) up into morning (slot 1 -> first in morning).
  const nextRows = moveItem(rows, 5, 1);
  const plan = resolveHabitDrop(nextRows, rows[5], meta, visibleIds(rows), initialOrder, initialOrder);
  assert.ok(plan);
  assert.equal(plan.targetGroup, 'morning');
  assert.equal(plan.groupChanged, true);
  // Hidden restMorning (index 1) and restAfternoon (index 3) remain in their exact slots.
  assert.deepEqual(plan.nextOrder, ['workEvening', 'restMorning', 'everyMorning', 'restAfternoon', 'workMorning']);

  // Verify round-trip placement after applying nextOrder + nextMetaPatch.
  const updatedMeta: Record<string, HabitPlacementInfo> = {
    ...meta,
    [plan.habitId]: { ...meta[plan.habitId], ...plan.nextMetaPatch! },
  };
  const reorderedHabits = orderByIds(habits, plan.nextOrder);
  const placedAfter = placeHabits(reorderedHabits, (id) => updatedMeta[id]);
  assert.deepEqual(
    placedAfter.map((entry) => `${entry.group}:${entry.habit.id}`),
    [
      'morning:workEvening',
      'morning:restMorning',
      'morning:everyMorning',
      'morning:workMorning',
      'afternoon:restAfternoon',
    ],
  );
});
