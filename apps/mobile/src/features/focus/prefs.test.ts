import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import {
  clampInt, defaultFocusPrefs, FOCUS_LIMITS, focusDoneTitle, nextBreak, normalizeFocusPrefs, parseFocusRestState,
  STOPWATCH_MAX_SECONDS, weeklyFocusStats,
} from './model.ts';

test('clampInt keeps custom durations inside valid server bounds', () => {
  assert.equal(clampInt(0, 1, 480, 25), 1);
  assert.equal(clampInt(999, 1, 480, 25), 480);
  assert.equal(clampInt(37.4, 1, 480, 25), 37);
  assert.equal(clampInt(Number.NaN, 1, 480, 25), 25);
});

test('normalizeFocusPrefs sanitizes partial or out-of-range stored preferences', () => {
  const normalized = normalizeFocusPrefs({ mode: 'timer', focusMinutes: 0, shortBreakMinutes: 120, timerMinutes: 90, autoNextFocus: false });
  assert.deepEqual(normalized, {
    ...defaultFocusPrefs,
    mode: 'timer',
    focusMinutes: 1,
    shortBreakMinutes: 60,
    timerMinutes: 90,
    autoNextFocus: false,
  });
  assert.equal(normalizeFocusPrefs({}).autoNextFocus, true);
});

test('nextBreak gives short breaks, a long break every N rounds, and no break in timer mode', () => {
  const pomo = { ...defaultFocusPrefs, mode: 'pomodoro' as const, shortBreakMinutes: 5, longBreakMinutes: 20, roundsBeforeLongBreak: 4 };
  assert.deepEqual(nextBreak(pomo, 0), { minutes: 5, seconds: 300, long: false });
  assert.deepEqual(nextBreak(pomo, 2), { minutes: 5, seconds: 300, long: false });
  assert.deepEqual(nextBreak(pomo, 3), { minutes: 20, seconds: 1200, long: true });
  // After the 4th round, round 5 starts a fresh cycle.
  assert.deepEqual(nextBreak(pomo, 4), { minutes: 5, seconds: 300, long: false });
  assert.equal(nextBreak({ ...pomo, mode: 'timer' }, 3), null);
  assert.equal(nextBreak({ ...pomo, mode: 'stopwatch' }, 3), null);
  assert.equal(normalizeFocusPrefs({ mode: 'stopwatch' }).mode, 'stopwatch');
});

test('weeklyFocusStats aggregates completed sessions across the last 7 local days', () => {
  const todayDate = Temporal.PlainDate.from('2026-11-23');
  const sessions = [
    { status: 'completed', started_at: '2026-11-23T01:00:00Z', ended_at: '2026-11-23T01:25:00Z' }, // 25m today
    { status: 'completed', started_at: '2026-11-23T02:00:00Z', ended_at: '2026-11-23T02:20:00Z' }, // 20m today
    { status: 'cancelled', started_at: '2026-11-23T03:00:00Z', ended_at: '2026-11-23T03:10:00Z' }, // ignored
    { status: 'completed', started_at: '2026-11-21T01:00:00Z', ended_at: '2026-11-21T01:30:00Z' }, // 30m 2 days ago
    { status: 'completed', started_at: '2026-11-10T01:00:00Z', ended_at: '2026-11-10T02:00:00Z' }, // outside 7-day window
  ];
  const stats = weeklyFocusStats(sessions, todayDate, 'Asia/Seoul');
  assert.equal(stats.days.length, 7);
  assert.equal(stats.totalCount, 3);
  assert.equal(stats.totalSeconds, 75 * 60);
  assert.equal(stats.maxMinutes, 45);
  assert.equal(stats.days[6].isToday, true);
  assert.equal(stats.days[6].minutes, 45);
  assert.equal(stats.days[4].minutes, 30);
});

test('weeklyFocusStats buckets by the logical day when the day starts after midnight', () => {
  // 02:30 on 11-24 in Seoul still belongs to 11-23 when the day starts at 04:00.
  const late = { status: 'completed', started_at: '2026-11-23T17:30:00Z', ended_at: '2026-11-23T18:00:00Z' };
  // 04:30 on 11-17 in Seoul starts 11-17; 03:30 on 11-17 is still 11-16, outside the window.
  const early = { status: 'completed', started_at: '2026-11-16T19:30:00Z', ended_at: '2026-11-16T19:40:00Z' };
  const before = { status: 'completed', started_at: '2026-11-16T18:30:00Z', ended_at: '2026-11-16T18:40:00Z' };
  const todayDate = Temporal.PlainDate.from('2026-11-23');
  const shifted = weeklyFocusStats([late, early, before], todayDate, 'Asia/Seoul', 4);
  assert.equal(shifted.days[6].minutes, 30);
  assert.equal(shifted.days[0].date, '2026-11-17');
  assert.equal(shifted.days[0].minutes, 10);
  assert.equal(shifted.totalCount, 2);
  // At the default midnight boundary the late session falls on 11-24, outside this window.
  const calendar = weeklyFocusStats([late, early, before], todayDate, 'Asia/Seoul');
  assert.equal(calendar.days[6].minutes, 0);
  assert.equal(calendar.totalCount, 2);
});

test('the longest timer stays distinct from the stopwatch sentinel', () => {
  assert.ok(FOCUS_LIMITS.focus.max * 60 < STOPWATCH_MAX_SECONDS);
  assert.equal(normalizeFocusPrefs({ mode: 'timer', timerMinutes: 480 }).timerMinutes, FOCUS_LIMITS.focus.max);
  assert.equal(normalizeFocusPrefs({ focusMinutes: 480 }).focusMinutes, FOCUS_LIMITS.focus.max);
});

test("focusDoneTitle names the planned length in the mode's own word", () => {
  assert.equal(focusDoneTitle('pomodoro', 25 * 60), '집중 25분 완료');
  assert.equal(focusDoneTitle('timer', 50 * 60), '타이머 50분 완료');
  // A 25-minute round extended twice by 5 minutes.
  assert.equal(focusDoneTitle('pomodoro', 25 * 60 + 600), '집중 35분 완료');
  assert.equal(focusDoneTitle('timer', 90 * 60), '타이머 1시간 30분 완료');
  assert.equal(focusDoneTitle('timer', 120 * 60), '타이머 2시간 완료');
});

test('parseFocusRestState preserves switched taskId/habitId across reload and honours autoNextFocus expiry', () => {
  const now = 1_700_000_000_000;
  // Switched task with sessionStartedAt preserved.
  const withStart = parseFocusRestState(JSON.stringify({
    endsAt: now + 180_000, seconds: 300, long: false, taskId: 'task-2', sessionStartedAt: '2026-11-23T01:00:00.000Z',
  }), now);
  assert.equal(withStart?.taskId, 'task-2');
  assert.equal(withStart?.sessionStartedAt, '2026-11-23T01:00:00.000Z');
  // Legacy or switched taskId without sessionStartedAt is still preserved instead of dropped.
  const withoutStart = parseFocusRestState(JSON.stringify({
    endsAt: now + 180_000, seconds: 300, long: false, taskId: 'task-3',
  }), now);
  assert.equal(withoutStart?.taskId, 'task-3');
  // Switched habitId preserved.
  const withHabit = parseFocusRestState(JSON.stringify({
    endsAt: now + 180_000, seconds: 300, long: true, habitId: 'habit-1', autoNextFocus: false,
  }), now);
  assert.equal(withHabit?.habitId, 'habit-1');
  assert.equal(withHabit?.autoNextFocus, false);
  // Expired break with autoNextFocus=false is dropped immediately.
  assert.equal(parseFocusRestState(JSON.stringify({
    endsAt: now - 1000, seconds: 300, long: false, autoNextFocus: false,
  }), now), null);
});
