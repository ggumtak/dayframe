import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { completedFocusEnd, STOPWATCH_MAX_SECONDS } from '../focus/model.ts';
import {
  adjustCalendar, buildWidgetMeta, calendarDateLabel, calendarDateRows, calendarGrid, focusState, habitToday,
  sendSavedFirst, snapshotTasks, staleFocusFinish, stopFocusFinish, todayOverview, todayWidgetItems, upcomingRows, widgetCheckAllowed, widgetDate,
  widgetRows, type WidgetTask,
} from './items.ts';

test('widget totals require a verified date, checking old and rollover snapshots before a write', async () => {
  const date = '2026-12-17';
  const habit = { id: 'h', name: '물', cadence: 'daily' as const, target_count: 8, timezone: 'Asia/Seoul',
    date, todayCount: 5, progress: 5 };
  const day = { date, todayCount: 5 };
  const failure = async () => { throw new Error('offline'); };
  const real = async () => [{ habit_id: 'h', user_id: 'u', status: 'completed' as const, count: 5, log_date: date, created_at: date }];
  assert.equal(await widgetCheckAllowed(habit, day, failure), false);
  assert.equal(await widgetCheckAllowed(habit, day, real), true);
  assert.equal(await widgetCheckAllowed(habit, { date, todayCount: 0 }, real), false);
  assert.equal(await widgetCheckAllowed({ ...habit, verified: true }, day, failure), true);
  const yesterday = { ...habit, date: '2026-12-16', verified: true };
  assert.equal(await widgetCheckAllowed(yesterday, { date, todayCount: 0 }, failure), false);
  assert.equal(await widgetCheckAllowed(yesterday, { date, todayCount: 0 }, real), false);
  assert.equal(await widgetCheckAllowed(yesterday, { date, todayCount: 0 }, async () => []), true);
});

// Local stand-in for the backend recurrence engine so this mobile unit test only depends on apps/mobile packages.
const nextOccurrence = (rule: string, timezone: string, _anchor: string, after: Temporal.Instant) => {
  const at = after.toZonedDateTimeISO(timezone);
  if (rule.startsWith('FREQ=DAILY')) return at.add({ days: 1 }).toInstant().toString();
  throw new Error('unsupported rule: ' + rule);
};

const now = Date.parse('2026-11-21T09:00:00Z'); // Saturday 18:00 in Seoul
let next = 0;
const task = (title: string, due_at: string | null, extra: Partial<WidgetTask> & { completed_at?: string } = {}) => ({
  id: String(++next), title, due_at, all_day: false, timezone: 'Asia/Seoul', priority: 4 as const,
  updated_at: '2026-11-20T00:00:00Z', recurrence_rule: null, completed_at: null, ...extra,
});

test('one unreadable deadline leaves healthy today, upcoming and calendar rows usable', () => {
  const today = task('today', '2026-11-21T12:00:00Z');
  const tomorrow = task('tomorrow', '2026-11-22T09:00:00Z');
  const bad = task('broken', today.due_at, { timezone: 'Invalid/Zone' });
  const rows = [bad, today, task('incomplete', 'invalid'), tomorrow];
  assert.deepEqual(widgetRows(rows, now).map(r => r.id), [today.id]);
  assert.deepEqual(upcomingRows(rows, now, 'Asia/Seoul').flatMap(r => r.kind === 'task' ? [r.id] : []), [tomorrow.id]);
  assert.deepEqual(calendarDateRows(rows, '2026-11-21', now).map(r => r.id), [today.id]);
  assert.deepEqual(adjustCalendar({}, bad, today), { '2026-11-21': 1 });
});

test('a cached timer outside the supported date range leaves the recorded minutes visible', () => {
  const running = { id: 'bad', startedAt: new Date(now).toISOString(), plannedSeconds: 1e14 };
  const focus = { running, date: '2026-11-21', count: 2, seconds: 300 };
  const result = focusState(focus, now, 'Asia/Seoul');
  assert.deepEqual([result.running, result.endsAt, result.minutes], [null, null, 5]);
});

test('the widget lists what is overdue and due today, oldest first', () => {
  const tasks = [
    task('저녁 운동', '2026-11-21T10:00:00Z'),
    task('장보기', '2026-11-20T15:00:00Z', { all_day: true }), // today, all day
    task('보고서', '2026-11-20T09:00:00Z', { priority: 1 }), // yesterday 18:00
    task('세금', '2026-11-18T15:00:00Z', { all_day: true }), // 11월 19일
    task('점심 약속', '2026-11-21T03:00:00Z'), // today 12:00, already past
    task('내일 회의', '2026-11-22T01:00:00Z'),
    task('언젠가', null),
  ];
  const rows = widgetRows(snapshotTasks(tasks, now), now);
  assert.deepEqual(rows.map((row) => [row.title, row.when, row.overdue]), [
    ['세금', '11월 19일', true],
    ['보고서', '어제', true],
    ['장보기', '', false],
    ['점심 약속', '오후 12:00', true],
    ['저녁 운동', '오후 7:00', false],
  ]);
});

test('todayOverview and todayWidgetItems separate overdue days and track today progress', () => {
  const tasks = [
    task('보고서', '2026-11-20T09:00:00Z', { projectName: '업무', subtaskLabel: '1/3' }),
    task('장보기', '2026-11-20T15:00:00Z', { all_day: true }),
    task('운동', '2026-11-21T10:00:00Z', { recurrence_rule: 'FREQ=DAILY' }),
  ];
  const rows = widgetRows(snapshotTasks(tasks, now), now);
  assert.equal(rows[0].meta, '#업무 · 1/3');
  assert.equal(rows[2].meta, '반복');
  const overview = todayOverview(rows, { date: '2026-11-21', count: 2 }, now, 'Asia/Seoul');
  assert.equal(overview.subtitle, '11월 21일 (토) · 기한 지남 1 · 오늘 2');
  assert.equal(overview.ratio, 0.5);
  assert.deepEqual(todayWidgetItems(rows).map((item) => (item.kind === 'section' ? '# ' + item.label : item.title)), [
    '# 기한 지남 · 1', '보고서', '# 오늘 · 2', '장보기', '운동',
  ]);
  const cleanOverview = todayOverview(rows.slice(1), { date: '2026-11-21', count: 2 }, now, 'Asia/Seoul');
  assert.equal(cleanOverview.subtitle, '11월 21일 (토) · 오늘 2/4 완료');
});

test('the snapshot keeps tasks across the displayed calendar range (> 8 days out) and drops finished or far-off tasks', () => {
  const kept = snapshotTasks([
    task('done', '2026-11-21T10:00:00Z', { completed_at: '2026-11-21T08:00:00Z' }),
    task('tomorrow', '2026-11-22T01:00:00Z'),
    task('next week', '2026-11-28T01:00:00Z'),
    task('next month', '2026-12-25T01:00:00Z'),
    task('two months ahead', '2027-01-31T01:00:00Z'),
    task('far future', '2027-04-01T01:00:00Z'),
  ], now);
  assert.deepEqual(kept.map((item) => item.title), ['tomorrow', 'next week', 'next month', 'two months ahead']);
  assert.equal('completed_at' in kept[0], false);
  // Calendar date rows > 8 days out now show up instead of being truncated.
  assert.deepEqual(calendarDateRows(kept, '2026-12-25', now).map((row) => row.title), ['next month']);
  // After midnight in Seoul, tomorrow's task becomes today's.
  assert.deepEqual(widgetRows(kept, Date.parse('2026-11-21T16:00:00Z')).map((row) => row.title), ['tomorrow']);
  assert.equal(widgetDate(now, 'Asia/Seoul'), '11월 21일 (토)');
});

test('the upcoming widget groups the next seven days, marks real tasks completable, and expands repeats', () => {
  const tasks = snapshotTasks([
    task('오늘 일', '2026-11-21T10:00:00Z'),
    task('회의', '2026-11-22T01:00:00Z'),
    task('장보기', '2026-11-21T15:00:00Z', { all_day: true }), // 11/22 all day
    task('보고서', '2026-11-24T00:00:00Z', { priority: 1 }), // 11/24 09:00
    task('다음 주 토', '2026-11-28T01:00:00Z'),
  ], now);
  assert.deepEqual(upcomingRows(tasks, now, 'Asia/Seoul').map((row) => (row.kind === 'day' ? '# ' + row.label + ' ' + row.count : row.title + ' ' + row.when)), [
    '# 내일 · 11월 22일 2', '장보기 ', '회의 오전 10:00',
    '# 화요일 · 11월 24일 1', '보고서 오전 9:00',
    '# 토요일 · 11월 28일 1', '다음 주 토 오전 10:00',
  ]);
  const repeating = snapshotTasks([
    task('영양제', '2026-11-21T10:00:00Z', { recurrence_rule: 'FREQ=DAILY', recurrence_anchor_at: '2026-11-21T10:00:00Z', recurrence_local_time: '19:00:00' }),
  ], now);
  const expanded = upcomingRows(repeating, now, 'Asia/Seoul', nextOccurrence);
  const previewTasks = expanded.filter((row): row is Extract<typeof row, { kind: 'task' }> => row.kind === 'task');
  assert.equal(previewTasks.length, 7);
  assert.equal(previewTasks[0].completable, false);
  assert.equal(previewTasks[0].meta, '반복 예정');
  assert.equal(buildWidgetMeta({ projectName: '건강', subtaskLabel: '2/3', recurrence_rule: 'FREQ=DAILY' }), '#건강 · 2/3 · 반복');
});

test('habit and focus figures roll over with the day', () => {
  const habit = { id: 'h', name: '물', cadence: 'daily' as const, target_count: 8, timezone: 'Asia/Seoul', date: '2026-11-21', todayCount: 5, progress: 5 };
  assert.deepEqual(habitToday(habit, now), { date: '2026-11-21', todayCount: 5, progress: 5 });
  assert.deepEqual(habitToday(habit, Date.parse('2026-11-21T16:00:00Z')), { date: '2026-11-22', todayCount: 0, progress: 0 });
  const weekly = { ...habit, cadence: 'weekly' as const, target_count: 3, date: '2026-11-18', todayCount: 1, progress: 2 }; // Wed
  assert.deepEqual(habitToday(weekly, now), { date: '2026-11-21', todayCount: 0, progress: 2 });
  assert.equal(habitToday(weekly, Date.parse('2026-11-23T01:00:00Z')).progress, 0); // next Monday
  // With weeks that start on Sunday, Sunday the 22nd already begins the next one.
  const sunday = Date.parse('2026-11-22T03:00:00Z');
  assert.equal(habitToday(weekly, sunday).progress, 2);
  assert.equal(habitToday(weekly, sunday, 0, 'sunday').progress, 0);

  const focus = { running: { id: 'f', startedAt: '2026-11-21T08:50:00Z', plannedSeconds: 1500 }, date: '2026-11-21', count: 2, seconds: 3000 };
  assert.deepEqual(focusState(focus, now, 'Asia/Seoul'), { running: focus.running, endsAt: '오후 6:15', count: 2, minutes: 50 });
  assert.equal(focusState(focus, Date.parse('2026-11-21T09:20:00Z'), 'Asia/Seoul').running, null);
  assert.equal(focusState(focus, Date.parse('2026-11-21T16:00:00Z'), 'Asia/Seoul').count, 0);
});

test('widgets honor dayStartHour after midnight without delaying timed-task overdue checks', () => {
  // 2026-11-22 01:30 KST (= 2026-11-21T16:30:00Z) with dayStartHour = 3 -> logical today is still 2026-11-21!
  const afterMidnight = Date.parse('2026-11-21T16:30:00Z');
  assert.equal(widgetDate(afterMidnight, 'Asia/Seoul', 3), '11월 21일 (토)');

  const tasks = [
    task('오늘 종일', '2026-11-20T15:00:00Z', { all_day: true }), // 11/21 all-day
    task('내일 일정', '2026-11-21T15:00:00Z', { all_day: true }), // 11/22 all-day
  ];
  const rowsAfterMidnight = widgetRows(tasks, afterMidnight, 3);
  assert.deepEqual(rowsAfterMidnight.map((row) => [row.title, row.overdueDay]), [['오늘 종일', false]]);

  // Calendar grid highlights 11/21 as today after midnight when dayStartHour = 3.
  const grid = calendarGrid(afterMidnight, 'Asia/Seoul', 0, {}, 3);
  assert.equal(grid.weeks.flat().find((cell) => cell?.today)?.date, '2026-11-21');

  // Habit & Focus still stay on 2026-11-21 after midnight when dayStartHour = 3.
  const habit = { id: 'h', name: '물', cadence: 'daily' as const, target_count: 8, timezone: 'Asia/Seoul', date: '2026-11-21', todayCount: 5, progress: 5 };
  assert.deepEqual(habitToday(habit, afterMidnight, 3), { date: '2026-11-21', todayCount: 5, progress: 5 });
  const focus = { running: null, date: '2026-11-21', count: 2, seconds: 3000 };
  assert.equal(focusState(focus, afterMidnight, 'Asia/Seoul', 3).count, 2);

  // At 14:00 KST with dayStartHour = 3, a task due at 12:30 KST MUST already be marked overdue!
  const afternoon = Date.parse('2026-11-21T05:00:00Z'); // 14:00 KST
  const lunchTask = [task('점심', '2026-11-21T03:30:00Z')]; // 12:30 KST
  assert.equal(widgetRows(lunchTask, afternoon, 3)[0]?.overdue, true);
  assert.equal(calendarDateRows(lunchTask, '2026-11-21', afternoon, undefined, '12h', 3)[0]?.overdue, true);
});

test('the calendar widget lays a month out Monday-first and marks today and busy days', () => {
  const grid = calendarGrid(now, 'Asia/Seoul', 0, { '2026-11-21': 2, '2026-11-30': 1 });
  assert.equal(grid.title, '11월');
  assert.equal(grid.weeks.length, 6); // November 2026 starts on a Sunday
  assert.deepEqual(grid.weeks[0].map((cell) => cell?.day ?? null), [null, null, null, null, null, null, 1]);
  const today = grid.weeks.flat().find((cell) => cell?.today);
  assert.deepEqual([today?.date, today?.count, today?.weekend], ['2026-11-21', 2, true]);
  assert.equal(grid.weeks[5][0]?.date, '2026-11-30');
  assert.equal(calendarGrid(now, 'Asia/Seoul', 2, {}).title, '2027년 1월');
  // Sunday-first places Nov 1 (Sunday) at column 0.
  const sunGrid = calendarGrid(now, 'Asia/Seoul', 0, {}, 0, 'sunday');
  assert.equal(sunGrid.weeks[0][0]?.day, 1);
});

test('adjustCalendar updates cached day counts when tasks are completed from a widget', () => {
  const prev = task('회의', '2026-11-21T10:00:00Z', { projectName: '업무' });
  assert.deepEqual(adjustCalendar({ '2026-11-21': 2, '2026-11-22': 1 }, prev, null), { '2026-11-21': 1, '2026-11-22': 1 });
  assert.deepEqual(adjustCalendar({ '2026-11-21': 1 }, prev, null), {});
  const nextRepeat = task('회의', '2026-11-22T10:00:00Z', { recurrence_rule: 'FREQ=DAILY' });
  assert.deepEqual(adjustCalendar({ '2026-11-21': 1, '2026-11-22': 1 }, prev, nextRepeat), { '2026-11-22': 1 });
});

test('calendarDateRows lists real tasks and repeat previews for a selected calendar day', () => {
  const tasks = snapshotTasks([
    task('저녁 운동', '2026-11-21T10:00:00Z', { priority: 2 }), // 11/21 19:00 Seoul
    task('장보기', '2026-11-20T15:00:00Z', { all_day: true }), // 11/21 all-day
    task('점심 약속', '2026-11-21T03:00:00Z', { priority: 1 }), // 11/21 12:00 Seoul (past)
    task('영양제', '2026-11-21T00:00:00Z', {
      recurrence_rule: 'FREQ=DAILY', recurrence_anchor_at: '2026-11-21T00:00:00Z', recurrence_local_time: '09:00:00',
    }), // 11/21 09:00 Seoul, repeats daily
    task('내일 회의', '2026-11-22T01:00:00Z', { projectName: '업무' }), // 11/22 10:00 Seoul
  ], now);

  // Selected today: all-day first, then chronological; overdue flag reflects `now`.
  const todayRows = calendarDateRows(tasks, '2026-11-21', now, nextOccurrence);
  assert.deepEqual(todayRows.map((row) => [row.title, row.when, row.overdue, row.completable]), [
    ['장보기', '', false, true],
    ['영양제', '오전 9:00', true, true],
    ['점심 약속', '오후 12:00', true, true],
    ['저녁 운동', '오후 7:00', false, true],
  ]);

  // Selected tomorrow: real task + daily repeat preview, respecting 24h time format.
  const tomorrowRows = calendarDateRows(tasks, '2026-11-22', now, nextOccurrence, '24h');
  assert.deepEqual(tomorrowRows.map((row) => [row.title, row.when, row.completable, row.meta]), [
    ['영양제', '09:00', false, '반복 예정'],
    ['내일 회의', '10:00', true, '#업무'],
  ]);

  // Invalid date returns empty safely; label formats cleanly.
  assert.deepEqual(calendarDateRows(tasks, 'not-a-date', now, nextOccurrence), []);
  assert.equal(calendarDateLabel('2026-11-26'), '11월 26일 (목)');
});


test('widget 완료 records the net time, capped at the planned length; a stopwatch has no cap', () => {
  const startedAt = '2026-11-21T09:00:00Z';
  const start = Date.parse(startedAt);
  const run = { id: 's', startedAt, plannedSeconds: 25 * 60 };
  const noPause = { pausedAt: null, pausedMs: 0 };
  // Tapped 40 minutes in: the round only lasted 25.
  assert.equal(completedFocusEnd(run, noPause, start + 40 * 60_000), start + 25 * 60_000);
  // Tapped 20 minutes in after a 5-minute pause: 15 minutes of focus.
  assert.equal(completedFocusEnd(run, { pausedAt: null, pausedMs: 5 * 60_000 }, start + 20 * 60_000), start + 15 * 60_000);
  // Tapped while paused: ends where it was paused.
  assert.equal(completedFocusEnd(run, { pausedAt: start + 10 * 60_000, pausedMs: 0 }, start + 30 * 60_000), start + 10 * 60_000);
  const stopwatch = { ...run, plannedSeconds: STOPWATCH_MAX_SECONDS };
  assert.equal(completedFocusEnd(stopwatch, noPause, start + 90 * 60_000), start + 90 * 60_000);
  assert.equal(completedFocusEnd(run, noPause, start), start + 1000);
  // Completion on another device can predate the last local pause.
  assert.equal(completedFocusEnd(run, { pausedAt: start + 120_000, pausedMs: 0 }, start + 75_000), start + 75_000);
});

test('a stale session: completed at its planned end, a stopwatch cancelled, a paused one ended where it paused', () => {
  const startedAt = '2026-11-21T09:00:00Z';
  const start = Date.parse(startedAt);
  const run = { id: 's', startedAt, plannedSeconds: 25 * 60 };
  const noPause = { pausedAt: null, pausedMs: 0 };
  assert.equal(staleFocusFinish(run, noPause, start + 10 * 60_000), null);
  assert.deepEqual(staleFocusFinish(run, noPause, start + 60 * 60_000), { status: 'completed', endedAt: start + 25 * 60_000 });
  // Resumed after a 10-minute pause: still running at minute 30.
  assert.equal(staleFocusFinish(run, { pausedAt: null, pausedMs: 10 * 60_000 }, start + 30 * 60_000), null);
  assert.deepEqual(staleFocusFinish(run, { pausedAt: null, pausedMs: 10 * 60_000 }, start + 40 * 60_000),
    { status: 'completed', endedAt: start + 25 * 60_000 });
  // Paused at minute 12 after 2 paused minutes: 10 minutes of focus.
  assert.deepEqual(staleFocusFinish(run, { pausedAt: start + 12 * 60_000, pausedMs: 2 * 60_000 }, start + 60 * 60_000),
    { status: 'completed', endedAt: start + 10 * 60_000 });
  // Paused 30 seconds in: a false start.
  assert.equal(staleFocusFinish(run, { pausedAt: start + 30_000, pausedMs: 0 }, start + 60 * 60_000)?.status, 'cancelled');
  const stopwatch = { ...run, plannedSeconds: STOPWATCH_MAX_SECONDS };
  assert.equal(staleFocusFinish(stopwatch, noPause, start + 60 * 60_000), null);
  assert.deepEqual(staleFocusFinish(stopwatch, noPause, start + 9 * 3_600_000),
    { status: 'cancelled', endedAt: start + STOPWATCH_MAX_SECONDS * 1000 });
});

test('widget 중단 (stopFocusFinish) honors paused time and never falsely completes a paused or resumed round', () => {
  const startedAt = '2026-11-21T09:00:00Z';
  const start = Date.parse(startedAt);
  const run = { id: 's', startedAt, plannedSeconds: 25 * 60 };
  const noPause = { pausedAt: null, pausedMs: 0 };

  // Stopped early without pause -> cancelled at wall now.
  assert.deepEqual(stopFocusFinish(run, noPause, start + 10 * 60_000), { status: 'cancelled', endedAt: start + 10 * 60_000 });
  // Stopped after planned end without pause -> completed at plannedEnd.
  assert.deepEqual(stopFocusFinish(run, noPause, start + 30 * 60_000), { status: 'completed', endedAt: start + 25 * 60_000 });
  // Paused for 15m and resumed -> at minute 30 only 15m net focused, so stopping MUST cancel at start + 15m (not complete!).
  assert.deepEqual(stopFocusFinish(run, { pausedAt: null, pausedMs: 15 * 60_000 }, start + 30 * 60_000),
    { status: 'cancelled', endedAt: start + 15 * 60_000 });
  // Paused for 15m and resumed -> at minute 45 net focus reached 30m >= 25m -> completed at plannedEnd.
  assert.deepEqual(stopFocusFinish(run, { pausedAt: null, pausedMs: 15 * 60_000 }, start + 45 * 60_000),
    { status: 'completed', endedAt: start + 25 * 60_000 });
  // Still paused at minute 10 and stopped at minute 40 -> cancelled at minute 10 (excluding the 30m pause).
  assert.deepEqual(stopFocusFinish(run, { pausedAt: start + 10 * 60_000, pausedMs: 0 }, start + 40 * 60_000),
    { status: 'cancelled', endedAt: start + 10 * 60_000 });
  // Stopwatch stopped after 5m pause at minute 20 -> cancelled at minute 15.
  const stopwatch = { ...run, plannedSeconds: STOPWATCH_MAX_SECONDS };
  assert.deepEqual(stopFocusFinish(stopwatch, { pausedAt: null, pausedMs: 5 * 60_000 }, start + 20 * 60_000),
    { status: 'cancelled', endedAt: start + 15 * 60_000 });
});

test('a widget quick add is saved before it is sent and kept until the server has it or refuses it', async () => {
  let saved: { id: string; text: string }[] = [{ id: 'older', text: '이전 줄' }];
  const change = async (edit: (items: typeof saved) => typeof saved) => { saved = edit(saved); };
  const item = { id: 'new', text: '우유 사기' };
  for (const [outcome, kept] of [['done', false], ['dropped', false], ['retry', true]] as const) {
    let seenWhileSending: string[] = [];
    const result = await sendSavedFirst(item, change, async () => {
      seenWhileSending = saved.map((row) => row.id);
      return outcome;
    });
    assert.equal(result, outcome);
    assert.deepEqual(seenWhileSending, ['older', 'new']);
    assert.deepEqual(saved.map((row) => row.id), kept ? ['older', 'new'] : ['older']);
  }
  // The task ends (or the request throws) mid-send: the text is still there for the next retry.
  saved = [];
  await assert.rejects(sendSavedFirst(item, change, async () => { throw new Error('killed'); }));
  assert.deepEqual(saved, [item]);
});
