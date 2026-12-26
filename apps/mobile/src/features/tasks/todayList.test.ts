import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { Habit, Task } from '../../lib/shared';
import { dayAppointments } from '../taskRun/appointments.ts';
import { runSteps } from '../taskRun/model.ts';
import { kindCopy } from './taskKindCopy.ts';
import { nextTasks, taskWindow, todayChain } from './nextTask.ts';
import {
  buildShareText, createRowContextReuser, createTodayReuser, dayProgress, dayQuickAddDefaults, deriveToday, filterTasksByTimeSlot, groupByPriority, groupByProject,
  groupByTimeOfDay, INBOX_GROUP, overdueMoveCount, partitionDailyFocus, planAutoTimeSlots, splitToday, taskTimeBucket,
  shownTasks, timeSlotCounts, timeSlotQuickAddPrefill, todayBadge, tomorrowChoices,
} from './todayList.ts';

test('defer offers exactly the displayed task IDs or the whole day including past and repeating tasks', () => {
  const all = [makeTask('past'), makeTask('morning'), makeTask('evening', { recurrence_rule: 'FREQ=DAILY' })];
  const visible = all.slice(2);
  assert.deepEqual(tomorrowChoices(all, visible, '저녁'), [
    { label: '저녁 1개만 내일로', tasks: visible }, { label: '하루 전체 3개 내일로', tasks: all },
  ]);
  assert.equal(tomorrowChoices(all, [], '오후')[0].tasks.length, 0);
  assert.deepEqual(tomorrowChoices(all, []), [{ label: '남은 일 3개 내일로', tasks: all }]);
});

test('selecting everything leaves folded 지난 일 rows alone, and takes them once they are open', () => {
  const past = [makeTask('past')];
  const flat = [makeTask('a'), makeTask('b')];
  const base = { past, groups: null, foldedGroups: new Set<string>(), selecting: true, mit: [], evening: [], flat };
  assert.deepEqual(shownTasks({ ...base, pastOpen: false }).map(t => t.id), ['a', 'b']);
  assert.deepEqual(shownTasks({ ...base, pastOpen: true }).map(t => t.id), ['past', 'a', 'b']);
});

test('a folded group is off the screen until selecting unfolds it', () => {
  const group = { key: 'work', projectId: null, overdue: [], due: [makeTask('a')] };
  const base = { past: [makeTask('past')], pastOpen: false, groups: [group], foldedGroups: new Set(['work']),
    mit: [makeTask('mit')], evening: [makeTask('eve')], flat: [] };
  assert.deepEqual(shownTasks({ ...base, selecting: false }).map(t => t.id), ['mit', 'eve']);
  assert.deepEqual(shownTasks({ ...base, selecting: true }).map(t => t.id), ['mit', 'a', 'eve']);
});

const nowMs = Date.parse('2026-11-23T03:00:00Z'); // Monday 2026-11-23 12:00 KST

function makeTask(id: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    user_id: 'u',
    project_id: null,
    section_id: null,
    parent_task_id: null,
    title: id,
    notes: null,
    priority: 4,
    position: 1024,
    due_at: null,
    all_day: false,
    timezone: 'Asia/Seoul',
    recurrence_rule: null,
    recurrence_mode: 'schedule',
    recurrence_anchor_at: null,
    recurrence_local_time: null,
    occurrence_at: null,
    duration_minutes: null,
    completed_at: null,
    created_at: '2026-11-20T00:00:00Z',
    updated_at: '2026-11-20T00:00:00Z',
    ...extra,
  };
}

const byDue = (a: Task, b: Task) => Date.parse(a.due_at ?? '9999-01-01') - Date.parse(b.due_at ?? '9999-01-01') || (a.id < b.id ? -1 : 1);

test('splitToday buckets by the task time zone, sorts, and drops subtasks whose parent is shown', () => {
  const late = makeTask('late', { due_at: '2026-11-21T15:00:00Z', all_day: true }); // 11-22 KST
  const todayPm = makeTask('today-pm', { due_at: '2026-11-23T06:00:00Z' }); // 15:00 KST
  const todayAm = makeTask('today-am', { due_at: '2026-11-23T00:00:00Z' }); // 09:00 KST
  const tomorrow = makeTask('tomorrow', { due_at: '2026-11-24T01:00:00Z' });
  const none = makeTask('none');
  const childOfShown = makeTask('child', { parent_task_id: 'today-pm', due_at: '2026-11-23T05:00:00Z' });
  const childOfHidden = makeTask('orphan', { parent_task_id: 'tomorrow', due_at: '2026-11-23T05:00:00Z' });
  // 2026-11-22T20:00Z is 11-23 in Seoul but still 11-22 in New York.
  const newYork = makeTask('ny', { due_at: '2026-11-22T20:00:00Z', timezone: 'America/New_York' });

  const { overdue, due } = splitToday([todayPm, late, tomorrow, none, childOfShown, childOfHidden, todayAm, newYork], byDue, nowMs);
  assert.deepEqual(overdue.map((task) => task.id), ['late']);
  assert.deepEqual(due.map((task) => task.id), ['ny', 'today-am', 'orphan', 'today-pm']);
});

test('splitToday for another day: tasks dated that day, no 지난 일, each in its own zone', () => {
  const late = makeTask('late', { due_at: '2026-11-21T15:00:00Z', all_day: true }); // 11-22 KST
  const today = makeTask('today', { due_at: '2026-11-23T00:00:00Z' }); // 11-23 KST
  const tomorrow = makeTask('tomorrow', { due_at: '2026-11-24T01:00:00Z' }); // 11-24 KST
  const yearEnd = makeTask('year-end', { due_at: '2026-12-31T03:00:00Z' });
  const all = [late, today, tomorrow, yearEnd];
  // Tomorrow: only what is dated tomorrow; nothing is overdue on another day.
  assert.deepEqual(splitToday(all, byDue, nowMs, 0, 1), { overdue: [], allOverdue: [], due: [tomorrow] });
  // Yesterday: an open task dated yesterday is that day's, not 지난 일.
  assert.deepEqual(splitToday(all, byDue, nowMs, 0, -1), { overdue: [], allOverdue: [], due: [late] });
  // Across a month and a year end.
  assert.deepEqual(splitToday(all, byDue, nowMs, 0, 38).due.map((task) => task.id), ['year-end']);
  // Today is unchanged by the parameter.
  assert.deepEqual(splitToday(all, byDue, nowMs, 0, 0), splitToday(all, byDue, nowMs));
});

test('groupByProject puts 미분류 first, then projects in their order, overdue before today inside each', () => {
  const a = (id: string, project: string | null) => makeTask(id, { project_id: project });
  const overdue = [a('o-work', 'work'), a('o-inbox', null)];
  const due = [a('d-home', 'home'), a('d-work', 'work'), a('d-gone', 'deleted'), a('d-inbox', null)];
  const groups = groupByProject(overdue, due, ['home', 'work', 'empty']);
  assert.deepEqual(groups.map((group) => group.key), [INBOX_GROUP, 'home', 'work']);
  assert.deepEqual(groups[0].overdue.map((task) => task.id), ['o-inbox']);
  assert.deepEqual(groups[0].due.map((task) => task.id), ['d-gone', 'd-inbox']);
  assert.equal(groups[0].projectId, null);
  assert.deepEqual(groups[2].overdue.map((task) => task.id), ['o-work']);
  assert.deepEqual(groups[2].due.map((task) => task.id), ['d-work']);
});

test('createTodayReuser keeps earlier objects when a re-derivation changes nothing', () => {
  const tasks = [
    makeTask('x', { due_at: '2026-11-23T01:00:00Z', project_id: 'p' }),
    makeTask('y', { due_at: '2026-11-23T02:00:00Z' }),
  ];
  const reuse = createTodayReuser();
  const first = reuse(deriveToday(tasks, byDue, ['p'], nowMs));
  const second = reuse(deriveToday(tasks, byDue, ['p'], nowMs + 60_000));
  assert.equal(second, first);

  // Completing `y` changes the inbox group and `due`, but the project group is the same object.
  const third = reuse(deriveToday([tasks[0]], byDue, ['p'], nowMs + 120_000));
  assert.notEqual(third, first);
  assert.notEqual(third.due, first.due);
  assert.equal(third.overdue, first.overdue);
  assert.equal(third.groups.length, 1);
  assert.equal(third.groups[0], first.groups[1]);
});

test('buildShareText lists open tasks with time and list, then what was done', () => {
  const text = buildShareText({
    date: Temporal.PlainDate.from('2026-11-23'),
    overdue: [makeTask('보고서 마무리', { due_at: '2026-11-22T06:00:00Z', project_id: 'w' })],
    due: [
      makeTask('운동', { due_at: '2026-11-23T06:00:00Z' }),
      makeTask('장보기', { due_at: '2026-11-22T15:00:00Z', all_day: true, project_id: 'h' }),
    ],
    doneTitles: ['메일 답장'],
    projectName: (id) => ({ w: '회사', h: '집' } as Record<string, string>)[id],
  });
  assert.equal(text, [
    '11월 23일 (월) 할 일',
    '☐ 보고서 마무리 (기한 지남) · 회사',
    '☐ 운동 · 오후 3:00',
    '☐ 장보기 · 집',
    '',
    '완료 1개',
    '☑ 메일 답장',
  ].join('\n'));
});

test('buildShareText returns null when there is nothing to share, and omits the done block when empty', () => {
  const date = Temporal.PlainDate.from('2026-11-23');
  assert.equal(buildShareText({ date, overdue: [], due: [], doneTitles: [], projectName: () => undefined }), null);
  assert.equal(
    buildShareText({ date, overdue: [], due: [makeTask('a')], doneTitles: [], projectName: () => undefined }),
    '11월 23일 (월) 할 일\n☐ a',
  );
});

test('groupByTimeOfDay and groupByPriority bucket Today tasks cleanly', () => {
  const late = makeTask('late', { due_at: '2026-11-21T15:00:00Z', all_day: true, priority: 2 });
  const am = makeTask('am', { due_at: '2026-11-23T00:00:00Z', priority: 1 }); // 09:00 KST
  const pm = makeTask('pm', { due_at: '2026-11-23T06:00:00Z', priority: 3 }); // 15:00 KST
  const eve = makeTask('eve', { due_at: '2026-11-23T11:00:00Z', priority: 4 }); // 20:00 KST
  const allDay = makeTask('all', { due_at: '2026-11-22T15:00:00Z', all_day: true, priority: 1 }); // 11-23 all day

  const byTime = groupByTimeOfDay([late], [am, pm, eve, allDay]);
  assert.deepEqual(byTime.map((g) => [g.title, g.overdue.length + g.due.length]), [
    ['기한 지남', 1], ['오전', 1], ['오후', 1], ['저녁', 1], ['종일', 1],
  ]);

  const byPrio = groupByPriority([late], [am, pm, eve, allDay]);
  assert.deepEqual(byPrio.map((g) => [g.title, g.overdue.map((t) => t.id), g.due.map((t) => t.id)]), [
    ['!!! 높음', [], ['am', 'all']],
    ['!! 중간', ['late'], []],
    ['! 낮음', [], ['pm']],
    ['우선순위 없음', [], ['eve']],
  ]);
});

test('splitToday respects dayStartHour for night-owl users past midnight', () => {
  // 2026-11-23T16:30:00Z is 2026-11-24 01:30 KST.
  const lateNightMs = Date.parse('2026-11-23T16:30:00Z');
  const nov23 = makeTask('nov23', { due_at: '2026-11-22T15:00:00Z', all_day: true }); // 11-23 KST
  const nov24 = makeTask('nov24', { due_at: '2026-11-23T15:00:00Z', all_day: true }); // 11-24 KST

  // With dayStartHour=0, 11-23 is overdue and 11-24 is today.
  const normal = splitToday([nov23, nov24], byDue, lateNightMs, 0);
  assert.deepEqual(normal.overdue.map((t) => t.id), ['nov23']);
  assert.deepEqual(normal.due.map((t) => t.id), ['nov24']);

  // With dayStartHour=3, 01:30 KST still counts as 11-23, so nov23 is today and nov24 is upcoming.
  const nightOwl = splitToday([nov23, nov24], byDue, lateNightMs, 3);
  assert.deepEqual(nightOwl.overdue.map((t) => t.id), []);
  assert.deepEqual(nightOwl.due.map((t) => t.id), ['nov23']);
});

test('splitToday handles DST spring-forward with dayStartHour without UTC drift', () => {
  // America/New_York springs forward on 2026-03-08 at 02:00 -> 03:00 (EDT = UTC-4).
  // 2026-03-08T07:30:00Z is 03:30 EDT (past dayStartHour=3 -> logical today is 2026-03-08).
  // Subtracting 3h in UTC would land on 04:30Z = 23:30 EST on 2026-03-07 (wrong day!).
  const springMs = Date.parse('2026-03-08T07:30:00Z');
  const mar7 = makeTask('mar7', { due_at: '2026-03-07T05:00:00Z', all_day: true, timezone: 'America/New_York' });
  const mar8 = makeTask('mar8', { due_at: '2026-03-08T05:00:00Z', all_day: true, timezone: 'America/New_York' });
  const result = splitToday([mar7, mar8], byDue, springMs, 3);
  assert.deepEqual(result.overdue.map((t) => t.id), ['mar7']);
  assert.deepEqual(result.due.map((t) => t.id), ['mar8']);
});

test('partitionDailyFocus isolates MIT and Evening tasks without duplicating them in daytime lists', () => {
  const o1 = makeTask('o1');
  const o2 = makeTask('o2');
  const d1 = makeTask('d1');
  const d2 = makeTask('d2');
  const d3 = makeTask('d3');

  const result = partitionDailyFocus([o1, o2], [d1, d2, d3], ['d2', 'o1', 'missing'], ['o1', 'd3']);
  assert.deepEqual(result.mitTasks.map((t) => t.id), ['d2', 'o1']);
  // o1 is already pinned as MIT so it is not duplicated in Evening.
  assert.deepEqual(result.eveningTasks.map((t) => t.id), ['d3']);
  assert.deepEqual(result.restOverdue.map((t) => t.id), ['o2']);
  assert.deepEqual(result.restDue.map((t) => t.id), ['d1']);
});

test('planAutoTimeSlots packs unscheduled tasks by priority around existing timed blocks', () => {
  const low = makeTask('low', { priority: 4, duration_minutes: 30, position: 1024 });
  const high = makeTask('high', { priority: 1, duration_minutes: 60, position: 2048 });
  const mid = makeTask('mid', { priority: 2, duration_minutes: null, position: 3072 });

  // Now is 09:40 (580); next 30-min slot is 10:00 (600). Block exists 10:00–11:00 (600..660).
  const plan = planAutoTimeSlots([low, high, mid], [{ start: 600, duration: 60 }], 580);
  assert.deepEqual(
    plan.map((item) => [item.task.id, item.minutes, item.duration]),
    [
      ['high', 660, 60], // 11:00–12:00
      ['mid', 720, 30], // 12:00–12:30
      ['low', 750, 30], // 12:30–13:00
    ],
  );
});

test('buildShareText supports 24h timeFormat', () => {
  const text = buildShareText({
    date: Temporal.PlainDate.from('2026-11-23'),
    overdue: [],
    due: [makeTask('운동', { due_at: '2026-11-23T06:00:00Z' })], // 15:00 KST
    doneTitles: [],
    projectName: () => undefined,
    timeFormat: '24h',
  });
  assert.equal(text, '11월 23일 (월) 할 일\n☐ 운동 · 15:00');
});

test('the same lead task is startable on phone, tablet, overview and focus, including post-midnight', () => {
  const morning = makeTask('morning', { due_at: '2026-11-23T00:00:00Z', duration_minutes: 60 });
  const lunch = makeTask('lunch', { due_at: '2026-11-23T02:30:00Z', duration_minutes: 60 });
  const later = makeTask('later', { due_at: '2026-11-23T05:00:00Z' });
  const allDay = makeTask('allDay', { due_at: '2026-11-22T15:00:00Z', all_day: true });
  const mit = makeTask('mit', { ...allDay, id: 'mit' });
  const due = [morning, lunch, later, allDay, mit];
  const prefs = { now: nowMs, chain: new Map(), mitIds: ['morning', 'mit'], evening: new Set<string>() };
  assert.deepEqual(nextTasks(due, prefs).map(task => task.id), ['lunch', 'mit', 'allDay']);
  assert.equal(nextTasks(due, { ...prefs, manualOrder: ['allDay', 'mit', 'lunch'] })[0].id, 'allDay');
  assert.equal(nextTasks([morning, later, allDay, mit], prefs)[0].id, 'mit');
  assert.equal(nextTasks([morning, later, allDay], prefs)[0].id, 'allDay');
  assert.equal(taskWindow(morning, nowMs), 'elapsed');
  assert.equal(taskWindow(later, nowMs), 'future');
  assert.deepEqual(nextTasks([morning, later], prefs), []);
  assert.equal(nextTasks([later], { ...prefs, now: nowMs + 149 * 60000 })[0].id, 'later');
  assert.deepEqual(nextTasks([later], { ...prefs, now: nowMs + 150 * 60000 }), []);
  const night = Date.parse('2026-11-23T16:10:00Z');
  assert.equal(taskWindow(later, night), 'elapsed');
  assert.equal(nextTasks([later, mit], { ...prefs, now: night, hour: 1, dayStartHour: 4, evening: new Set(['mit']) })[0].id, 'mit');
  assert.deepEqual(nextTasks([], prefs), []);
});

test('an unlocked step beats a pin, but neither a link nor a pin revives an elapsed appointment', () => {
  const later = makeTask('later', { due_at: '2026-11-23T05:00:00Z' });
  const practice = makeTask('practice', { all_day: true });
  const mit = makeTask('mit', { all_day: true });
  const due = [practice, mit, later];
  const links = { practice: { kind: 'habit' as const, id: 'h' }, later: { kind: 'task' as const, id: 'done' } };
  const state = (status: 'open' | 'done') => todayChain(due, links, new Map(), new Set(['done']), new Map([['h', status]]), 0, nowMs);
  const prefs = { now: nowMs, mitIds: ['mit'], evening: new Set<string>(), chain: state('open') };
  assert.deepEqual(nextTasks(due, prefs).map(task => task.id), ['mit']);
  assert.deepEqual(nextTasks([practice], { ...prefs, mitIds: ['practice'] }), []);
  const ready = { ...prefs, chain: state('done') };
  assert.equal(nextTasks(due, ready)[0].id, 'practice');
  assert.equal(nextTasks(due, { ...ready, now: nowMs + 130 * 60000 })[0].id, 'later');
  assert.equal(nextTasks(due, { ...ready, now: nowMs + 150 * 60000 })[0].id, 'practice');
});

test('dayProgress hides an empty day', () => {
  assert.equal(dayProgress(0, 0), null);
  assert.equal(dayProgress(3, 1), 0.25);
  assert.equal(dayProgress(0, 2), 1);
});

test('taskTimeBucket classifies timed tasks by local hour boundaries, evening overrides, and linked habits', () => {
  // All times in Asia/Seoul (UTC+9) unless overridden.
  const midnight = makeTask('midnight', { due_at: '2026-11-22T15:00:00Z' }); // 00:00 KST
  const lateAm = makeTask('late-am', { due_at: '2026-11-23T02:59:00Z' }); // 11:59 KST
  const noon = makeTask('noon', { due_at: '2026-11-23T03:00:00Z' }); // 12:00 KST
  const latePm = makeTask('late-pm', { due_at: '2026-11-23T08:59:00Z' }); // 17:59 KST
  const sixPm = makeTask('six-pm', { due_at: '2026-11-23T09:00:00Z' }); // 18:00 KST
  const night = makeTask('night', { due_at: '2026-11-23T14:59:00Z' }); // 23:59 KST
  const allDay = makeTask('all-day', { due_at: '2026-11-22T15:00:00Z', all_day: true });
  const unscheduled = makeTask('unscheduled');
  // 2026-11-23T15:00:00Z is 00:00 next day in Seoul, but 10:00 EST in New York (morning).
  const nyMorning = makeTask('ny-am', { due_at: '2026-11-23T15:00:00Z', timezone: 'America/New_York' });

  assert.equal(taskTimeBucket(midnight), 'morning');
  assert.equal(taskTimeBucket(lateAm), 'morning');
  assert.equal(taskTimeBucket(noon), 'afternoon');
  assert.equal(taskTimeBucket(latePm), 'afternoon');
  assert.equal(taskTimeBucket(sixPm), 'evening');
  assert.equal(taskTimeBucket(night), 'evening');
  assert.equal(taskTimeBucket(allDay), 'allday');
  assert.equal(taskTimeBucket(unscheduled), 'allday');
  assert.equal(taskTimeBucket(nyMorning), 'morning');

  // Explicit eveningIds override both timed and untimed tasks.
  const eveningIds = new Set(['late-am', 'all-day']);
  assert.equal(taskTimeBucket(lateAm, eveningIds), 'evening');
  assert.equal(taskTimeBucket(allDay, eveningIds), 'evening');

  // Linked habit bucket applies only to untimed tasks (not explicit times or eveningIds).
  const linked = (task: Task) => (task.id === 'all-day' ? 'morning' : task.id === 'unscheduled' ? 'afternoon' : 'evening');
  assert.equal(taskTimeBucket(allDay, undefined, linked), 'morning');
  assert.equal(taskTimeBucket(unscheduled, undefined, linked), 'afternoon');
  assert.equal(taskTimeBucket(lateAm, undefined, linked), 'morning'); // own time wins over linked 'evening'
  assert.equal(taskTimeBucket(allDay, eveningIds, linked), 'evening'); // eveningIds wins over linked 'morning'
  assert.equal(taskTimeBucket(allDay, undefined, () => null), 'allday');
});

test('filterTasksByTimeSlot filters by slot and preserves order while keeping all-day tasks in all', () => {
  const am = makeTask('am', { due_at: '2026-11-23T00:00:00Z' }); // 09:00 KST
  const pm = makeTask('pm', { due_at: '2026-11-23T05:00:00Z' }); // 14:00 KST
  const eve = makeTask('eve', { due_at: '2026-11-23T11:00:00Z' }); // 20:00 KST
  const allDay = makeTask('all-day', { due_at: '2026-11-22T15:00:00Z', all_day: true });
  const chainedMorning = makeTask('chained-am', { due_at: '2026-11-22T15:00:00Z', all_day: true });
  const markedEve = makeTask('marked-eve', { due_at: '2026-11-22T15:00:00Z', all_day: true });

  const list = [am, pm, eve, allDay, chainedMorning, markedEve];
  const eveningIds = new Set(['marked-eve']);
  const linked = (task: Task) => (task.id === 'chained-am' ? 'morning' : null);

  const allResult = filterTasksByTimeSlot(list, 'all', eveningIds, linked);
  assert.notEqual(allResult, list);
  assert.deepEqual(allResult.map((t) => t.id), ['am', 'pm', 'eve', 'all-day', 'chained-am', 'marked-eve']);
  assert.deepEqual(filterTasksByTimeSlot(list, 'morning', eveningIds, linked).map((t) => t.id), ['am', 'chained-am']);
  assert.deepEqual(filterTasksByTimeSlot(list, 'afternoon', eveningIds, linked).map((t) => t.id), ['pm']);
  assert.deepEqual(filterTasksByTimeSlot(list, 'evening', eveningIds, linked).map((t) => t.id), ['eve', 'marked-eve']);
});

test('remaining counts include only the matching time slots of open list habits, linked tasks and marked evening tasks', () => {
  const due = [
    makeTask('am', { due_at: '2026-11-23T01:00:00Z' }),
    makeTask('late', { due_at: '2026-11-23T01:00:00Z' }),
    makeTask('chained'),
    makeTask('all-day'),
  ];
  const counts = timeSlotCounts(due, 2, new Set(['late']), (task) => task.id === 'chained' ? 'afternoon' : null,
    ['anytime', 'morning', 'morning', 'evening']);
  assert.deepEqual(counts, { all: 10, morning: 3, afternoon: 1, evening: 2 });
  assert.deepEqual(timeSlotCounts([], 0, new Set(), () => null, []), { all: 0, morning: 0, afternoon: 0, evening: 0 });
});

test('timeSlotQuickAddPrefill returns the expected Korean time prefix for each slot', () => {
  assert.equal(timeSlotQuickAddPrefill('all'), undefined);
  assert.equal(timeSlotQuickAddPrefill('morning'), '오전 9시 ');
  assert.equal(timeSlotQuickAddPrefill('afternoon'), '오후 2시 ');
  assert.equal(timeSlotQuickAddPrefill('evening'), '저녁 7시 ');
});

test('quick add pins a slot to the displayed day even when its prefilled time is past', () => {
  const today = '2026-12-12';
  const otherDay = '2026-12-09';
  for (const slot of ['morning', 'afternoon', 'evening'] as const) {
    assert.deepEqual(dayQuickAddDefaults(today, true, slot), {
      dueToday: true, dueDate: today, initialText: timeSlotQuickAddPrefill(slot),
    });
    assert.equal(dayQuickAddDefaults(otherDay, false, slot).dueDate, otherDay);
  }
  assert.equal(dayQuickAddDefaults(today, true).dueDate, undefined);
  assert.equal(dayQuickAddDefaults(otherDay, false).dueDate, otherDay);
});

test('badge changes at the actual start and end, with no recommendation for a generic fallback', () => {
  const task = makeTask('a', { due_at: '2026-11-23T00:30:00Z', duration_minutes: 45 });
  const start = Date.parse(task.due_at!);
  assert.equal(todayBadge(task, start - 1, false), null);
  assert.equal(todayBadge(task, start, false)?.label, '지금');
  assert.equal(todayBadge(task, start + 45 * 60000, false), null);
  assert.equal(todayBadge(makeTask('b'), 570, true)?.label, '추천');
  assert.equal(todayBadge(makeTask('b'), 570, false), null);
});

test('visible appointment child shares Today parent eligibility, focus queue stays root only', () => {
  const due_at = new Date(nowMs + 1000).toISOString();
  const child = makeTask('child', { parent_task_id: 'parent', due_at });
  const select = (parent: Task) => dayAppointments([child, parent], new Set(['child']), nowMs, nowMs + 2000, nowMs, 0);
  assert.equal(select(makeTask('parent'))[0].id, child.id);
  assert.deepEqual(select(makeTask('parent', { due_at })), []);
  assert.deepEqual(runSteps([child]), []);
});

test('overdue move count includes appointments and nested rows, separate from visible row count', () => {
  const past = { due_at: new Date(nowMs - 86400000).toISOString() };
  const tasks = [makeTask('work', past), makeTask('appointment', past)];
  const checks = new Set(['appointment']);
  const count = overdueMoveCount(splitToday(tasks, byDue, nowMs).allOverdue, checks);
  assert.deepEqual(count, { total: 2, appointments: 1 });
  assert.match(kindCopy.moveAll(count.total, count.appointments), /^2개.*약속.*1개/);
  const nested = splitToday([...tasks, makeTask('child', { ...past, parent_task_id: 'work' })], byDue, nowMs);
  assert.equal(nested.overdue.length, 2);
  assert.equal(overdueMoveCount(nested.allOverdue, checks).total, 3);
});

test('time cards retain the given task and habit order, including habit-only and all-day cards', () => {
  const at = (id: string, hour: number) => makeTask(id, { due_at: '2026-11-23T' + hour + ':00:00+09:00' });
  const due = [at('marked', 10), at('late', 20), at('early', 19), { ...at('any', 12), all_day: true }];
  const habits = ['H', 'B', 'C', 'evening', 'rotation'].map(id => ({ id }) as Habit);
  const groups = groupByTimeOfDay([], due, new Set(['marked']), habits, new Map([
    ['H', 'morning'], ['B', 'morning'], ['C', 'morning'], ['evening', 'evening'], ['rotation', 'anytime'],
  ]));
  assert.deepEqual(groups.map(g => [g.title, ...[...(g.beforeTasks ?? []), ...g.due].map(row => row.id)]), [
    ['오전', 'H', 'B', 'C'], ['저녁', 'evening', 'marked', 'late', 'early'], ['종일', 'rotation', 'any'],
  ]);
  assert.deepEqual(runSteps(groups.flatMap(g => g.due)).map(step => step.id), ['marked', 'late', 'early', 'any']);
  assert.equal(taskTimeBucket(due[0]), 'morning');
});

test('unchanged minute ticks reuse both row contexts and genuine changes invalidate only their own context', () => {
  const reuse = createRowContextReuser();
  const tick = (id: string, label: string) => reuse(new Set([id]), new Map([['B', label]]));
  const first = tick('a', 'wait');
  const next = tick('a', 'wait');
  assert.equal(next.elapsed, first.elapsed);
  assert.equal(next.waitLabels, first.waitLabels);
  const changed = tick('b', 'wait');
  assert.notEqual(changed.elapsed, first.elapsed);
  assert.equal(changed.waitLabels, first.waitLabels);
  assert.notEqual(tick('b', 'renamed').waitLabels, first.waitLabels);
});
