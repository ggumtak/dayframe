import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildStopSummaryToast,
  EMPTY_POMODORO_PROGRESS,
  formatGroupItemBreakdown,
  formatGroupProgressSummary,
  formatHabitSetBadge,
  getGroupProgress,
  getHabitSetProgress,
  groupPlannedByItem,
  groupPlannedTotalSlots,
  habitPlannedTotalSets,
  normalizePomodoroProgress,
  recordGroupSlot,
  recordHabitSet,
  resetGroupProgressInState,
  resetHabitProgressInState,
  restoreGroupProgressInState,
  rotationItemKey,
} from './pomodoroProgressModel.ts';
import type { PomodoroRotationGroup } from './rotationsModel.ts';

const group: PomodoroRotationGroup = {
  id: 'g-study',
  name: '어학 루틴',
  items: [
    { name: '영어', habitId: 'h-en' },
    { name: '일본어', habitId: 'h-jp' },
  ],
  focus: 25,
  rest: 5,
  repeatMode: 'cycles',
  cycles: 3,
};

test('tracks rotation group slots and per-item breakdowns across partial stops and completion', () => {
  assert.equal(groupPlannedTotalSlots(group), 6);
  assert.deepEqual(groupPlannedByItem(group), { 'h-en': 3, 'h-jp': 3 });
  assert.equal(rotationItemKey(group.items[0]), 'h-en');
  assert.equal(rotationItemKey({ name: '독서' }), '독서');

  const date = '2026-12-05';
  let state = EMPTY_POMODORO_PROGRESS;

  // Before starting: 0/6
  const initial = getGroupProgress(state, date, group);
  assert.equal(initial.completedSlots, 0);
  assert.equal(initial.remainingSlots, 6);
  assert.equal(initial.isPartial, false);
  assert.equal(initial.isComplete, false);
  assert.equal(formatGroupProgressSummary(initial), '');
  assert.equal(formatGroupItemBreakdown(group, initial), '');

  // Complete 2 slots (영어 1 + 일본어 1) then stop midway
  const totalSlots = groupPlannedTotalSlots(group);
  const totalByItem = groupPlannedByItem(group);
  state = recordGroupSlot(state, { date, groupId: group.id, itemKey: 'h-en', totalSlots, totalByItem });
  state = recordGroupSlot(state, { date, groupId: group.id, itemKey: 'h-jp', totalSlots, totalByItem });

  const partial = getGroupProgress(state, date, group);
  assert.equal(partial.completedSlots, 2);
  assert.equal(partial.remainingSlots, 4);
  assert.equal(partial.isPartial, true);
  assert.equal(partial.isComplete, false);
  assert.equal(formatGroupProgressSummary(partial), '오늘 2/6세트 · 4세트 남음');
  assert.equal(formatGroupItemBreakdown(group, partial), '영어 1/3 · 일본어 1/3');
  assert.equal(
    buildStopSummaryToast(2, 4),
    '완료한 2세트는 기록했고, 남은 4세트는 다음에 이어서 할 수 있어요.',
  );

  // Complete remaining 4 slots -> reaches 6/6 complete
  state = recordGroupSlot(state, { date, groupId: group.id, itemKey: 'h-en', totalSlots, totalByItem });
  state = recordGroupSlot(state, { date, groupId: group.id, itemKey: 'h-jp', totalSlots, totalByItem });
  state = recordGroupSlot(state, { date, groupId: group.id, itemKey: 'h-en', totalSlots, totalByItem });
  state = recordGroupSlot(state, { date, groupId: group.id, itemKey: 'h-jp', totalSlots, totalByItem });

  const done = getGroupProgress(state, date, group);
  assert.equal(done.completedSlots, 6);
  assert.equal(done.remainingSlots, 0);
  assert.equal(done.isPartial, false);
  assert.equal(done.isComplete, true);
  assert.equal(formatGroupProgressSummary(done), '오늘 6/6세트 완료');
  assert.equal(formatGroupItemBreakdown(group, done), '영어 3/3 · 일본어 3/3');

  // Next logical day resets cleanly
  const tomorrow = getGroupProgress(state, '2026-12-06', group);
  assert.equal(tomorrow.completedSlots, 0);
  assert.equal(tomorrow.remainingSlots, 6);
  assert.equal(tomorrow.isPartial, false);
});

test('tracks finite multi-round habit sets, formats partial badges, and resets on demand or new day', () => {
  assert.equal(habitPlannedTotalSets({ focus: 25, rest: 5, rounds: 4 }), 4);
  assert.equal(habitPlannedTotalSets({ focus: 25, rest: 5 }), null);
  assert.equal(
    habitPlannedTotalSets({ focus: 25, rest: 5, rounds: 2, subjects: [{ name: 'A' }, { name: 'B' }] }),
    4,
  );

  const date = '2026-12-05';
  let state = EMPTY_POMODORO_PROGRESS;
  state = recordHabitSet(state, { date, habitId: 'h-en', totalSets: 3 });

  const oneOfThree = getHabitSetProgress(state, date, 'h-en', 3);
  assert.deepEqual(oneOfThree, {
    completedSets: 1,
    totalSets: 3,
    remainingSets: 2,
    isPartial: true,
    isComplete: false,
  });
  assert.equal(formatHabitSetBadge(oneOfThree), '1/3세트');

  // Even without configured totalSets (e.g. from a rotation group), stored totalSets is remembered
  const inferred = getHabitSetProgress(state, date, 'h-en');
  assert.equal(formatHabitSetBadge(inferred), '1/3세트');

  // Reach 3/3 -> no longer partial
  state = recordHabitSet(state, { date, habitId: 'h-en', totalSets: 3 });
  state = recordHabitSet(state, { date, habitId: 'h-en', totalSets: 3 });
  const complete = getHabitSetProgress(state, date, 'h-en', 3);
  assert.equal(complete?.isComplete, true);
  assert.equal(complete?.remainingSets, 0);
  assert.equal(formatHabitSetBadge(complete), '');

  // Reset removes habit entry
  const reset = resetHabitProgressInState(state, date, 'h-en');
  assert.equal(getHabitSetProgress(reset, date, 'h-en', 3)?.completedSets, 0);
});

test('normalizePomodoroProgress drops stale dates and malformed entries, and resetGroupProgressInState clears linked habits', () => {
  const date = '2026-12-05';
  let state = EMPTY_POMODORO_PROGRESS;
  state = recordGroupSlot(state, { date, groupId: group.id, itemKey: 'h-en', totalSlots: 6, totalByItem: { 'h-en': 3, 'h-jp': 3 } });
  state = recordHabitSet(state, { date, habitId: 'h-en', totalSets: 3 });

  const parsedSameDay = normalizePomodoroProgress(JSON.parse(JSON.stringify(state)), date);
  assert.equal(parsedSameDay.groups[group.id]?.completedSlots, 1);
  assert.equal(parsedSameDay.habits['h-en']?.completedSets, 1);

  const parsedNextDay = normalizePomodoroProgress(JSON.parse(JSON.stringify(state)), '2026-12-06');
  assert.deepEqual(parsedNextDay, { date: '2026-12-06', groups: {}, habits: {} });

  const cleared = resetGroupProgressInState(parsedSameDay, date, group.id, ['h-en', 'h-jp']);
  assert.equal(cleared.groups[group.id], undefined);
  assert.equal(cleared.habits['h-en'], undefined);
});

test('undoing a reset restores the group and its habits, but not over sets recorded since', () => {
  const date = '2026-12-05';
  let before = recordGroupSlot(EMPTY_POMODORO_PROGRESS, { date, groupId: group.id, itemKey: 'h-en', totalSlots: 6, totalByItem: { 'h-en': 3, 'h-jp': 3 } });
  before = recordHabitSet(before, { date, habitId: 'h-en', totalSets: 3 });
  before = recordHabitSet(before, { date, habitId: 'h-en', totalSets: 3 });
  before = recordHabitSet(before, { date, habitId: 'other', totalSets: 2 });
  const linked = ['h-en', 'h-jp'];
  const reset = resetGroupProgressInState(before, date, group.id, linked);
  assert.deepEqual(restoreGroupProgressInState(reset, before, group.id, linked), before);

  const since = recordHabitSet(reset, { date, habitId: 'h-en', totalSets: 3 });
  const restored = restoreGroupProgressInState(since, before, group.id, linked);
  assert.equal(restored.habits['h-en']?.completedSets, 1);
  assert.deepEqual(restored.groups, before.groups);

  // Undone after the day changed: yesterday's sets do not belong to today.
  const tomorrow = { date: '2026-12-06', groups: {}, habits: {} };
  assert.equal(restoreGroupProgressInState(tomorrow, before, group.id, linked), tomorrow);
});
