import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STOPWATCH_MAX_SECONDS } from './model.ts';
import { lengthPatch, pomoSummary, recentLengths } from './recentLengths.ts';

const used = (minutes: number, more = {}) => ({ id: 's' + minutes, planned_seconds: minutes * 60, status: 'completed' as const, ...more });

test('with nothing recorded the usual three are offered', () => {
  assert.deepEqual(recentLengths([]), [15, 25, 50]);
});

test('the last three different lengths, shortest first', () => {
  assert.deepEqual(recentLengths([used(40), used(40), used(25), used(90), used(10)]), [25, 40, 90]);
});

test('fewer than three are filled up, 25 before the others, and always three', () => {
  assert.deepEqual(recentLengths([used(40)]), [15, 25, 40]);
  assert.deepEqual(recentLengths([used(40), used(60)]), [25, 40, 60]);
  assert.deepEqual(recentLengths([used(25)]), [15, 25, 50]);
  assert.deepEqual(recentLengths([used(50), used(15)]), [15, 25, 50]);
});

test('a stopwatch, a cancelled record, odd seconds, a very short one and what is skipped are left out', () => {
  const list = [used(1, { planned_seconds: STOPWATCH_MAX_SECONDS }), used(45, { status: 'cancelled' }), used(1, { planned_seconds: 1501 }), used(3),
    used(20, { id: 'quiet' })];
  assert.deepEqual(recentLengths(list, id => id === 'quiet'), [15, 25, 50]);
});

test('a length brings its breaks along in 뽀모도로 only, and keeps them when it has none of its own', () => {
  assert.deepEqual(lengthPatch('pomodoro', 50), { focusMinutes: 50, shortBreakMinutes: 10, longBreakMinutes: 30 });
  assert.deepEqual(lengthPatch('pomodoro', 40), { focusMinutes: 40 });
  assert.deepEqual(lengthPatch('timer', 50), { timerMinutes: 50 });
});

test('the line under the clock names the sets the next press runs', () => {
  assert.equal(pomoSummary(25, 5, null), '25분 · 계속 반복 · 휴식 5분');
  assert.equal(pomoSummary(25, 5, { left: 4, total: 4 }), '25분 · 4세트 · 휴식 5분');
  assert.equal(pomoSummary(50, 10, { left: 1, total: 3 }), '50분 · 2/3세트 완료 · 휴식 10분');
});
