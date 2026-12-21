import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isFullHistoryKey, keys } from './keys.ts';

test('only the full-history reads are left out of the open-app poll', () => {
  for (const key of [keys.completedTasks, keys.habitLogs('h'), keys.focus]) assert.equal(isFullHistoryKey(key), true);
  for (const key of [
    keys.tasks, keys.completedSubtasks('p'), keys.doneOn('2026-12-22'), keys.done, keys.recentHabitLogs('h', 7),
    keys.habitStats('h'), keys.habits, keys.projects, keys.update, keys.me,
  ]) assert.equal(isFullHistoryKey(key), false);
});
