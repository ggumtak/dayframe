import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { Habit, Task } from '../../lib/shared.ts';
import {
  type ClipboardPayload,
  clipboardSummaryLabel,
  type CopiedHabitMeta,
  pasteAutoHint,
  pasteLocationLabel,
  resolveHabitPasteSpec,
  resolveTaskPasteSpec,
  snapshotHabit,
  snapshotTask,
} from './itemClipboardModel.ts';

function makeTask(id: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    user_id: 'u1',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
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
    ...extra,
  };
}

function makeHabit(id: string, extra: Partial<Habit> = {}): Habit {
  return {
    id,
    user_id: 'u1',
    created_at: '2026-12-01T00:00:00Z',
    name: id,
    cadence: 'daily',
    target_count: 1,
    timezone: 'Asia/Seoul',
    start_date: '2026-12-01',
    archived_at: null,
    ...extra,
  };
}

function localParts(iso: string | null | undefined, timeZone: string): { date: string; hour: number; minute: number } {
  assert.ok(iso, 'expected an ISO instant');
  const zdt = Temporal.Instant.from(iso).toZonedDateTimeISO(timeZone);
  return { date: zdt.toPlainDate().toString(), hour: zdt.hour, minute: zdt.minute };
}

test('snapshotTask captures timed vs all-day timeMinutes, deduplicated tags, and open subtasks sorted by position', () => {
  // 2026-12-05 08:30 KST === 2026-12-04T23:30:00Z
  const timed = makeTask('t1', {
    title: '아침 운동',
    notes: '스트레칭 포함',
    priority: 2,
    duration_minutes: 45,
    due_at: '2026-12-04T23:30:00Z',
    all_day: false,
    timezone: 'Asia/Seoul',
    project_id: 'health',
    section_id: 'sec-1',
    recurrence_rule: 'FREQ=DAILY',
    recurrence_mode: 'schedule',
    recurrence_local_time: '08:30:00',
  });
  const subtasks = [
    makeTask('sub-b', { title: '러닝 20분', position: 2048, priority: 3, duration_minutes: 20, notes: '천천히' }),
    makeTask('sub-done', { title: '이미 끝남', position: 512, completed_at: '2026-12-05T00:00:00Z' }),
    makeTask('sub-a', { title: '준비운동', position: 1024, priority: 4, duration_minutes: 5, notes: null }),
  ];

  const copied = snapshotTask(timed, { tagNames: ['건강', ' 루틴 ', '건강', ''], subtasks });
  assert.equal(copied.timeMinutes, 8 * 60 + 30);
  assert.equal(copied.all_day, false);
  assert.deepEqual(copied.tagNames, ['건강', '루틴']);
  assert.deepEqual(copied.subtasks, [
    { title: '준비운동', priority: 4, duration_minutes: 5, notes: null },
    { title: '러닝 20분', priority: 3, duration_minutes: 20, notes: '천천히' },
  ]);
  // Original subtasks array must not be mutated by sorting.
  assert.equal(subtasks[0].id, 'sub-b');

  // All-day task yields null timeMinutes and strips stray section_id when project_id is null.
  const allDay = makeTask('t2', {
    due_at: '2026-12-04T15:00:00Z',
    all_day: true,
    project_id: null,
    section_id: 'stray',
  });
  const copiedAllDay = snapshotTask(allDay);
  assert.equal(copiedAllDay.timeMinutes, null);
  assert.equal(copiedAllDay.all_day, true);
  assert.equal(copiedAllDay.project_id, null);
  assert.equal(copiedAllDay.section_id, null);
});

test('snapshotHabit strips after link and deep-copies weekdays and pomodoro subjects', () => {
  const habit = makeHabit('h1', { name: '일본어 공부', cadence: 'weekly', target_count: 5 });
  const weekdays = [1, 3, 5];
  const subjects = [
    { name: '단어', minutes: 15, app: 'com.anki', appLabel: 'Anki' },
    { name: '회화', minutes: 25 },
  ];
  const sourceMeta: CopiedHabitMeta & { after?: string } = {
    timeOfDay: 'morning',
    after: 'wake',
    days: 'work',
    weekdays,
    app: 'com.anki',
    appLabel: 'Anki',
    minutes: 30,
    pomodoro: { focus: 25, rest: 5, rounds: 2, subjects },
    emoji: '🇯🇵',
    color: 'blue',
    quote: '매일 조금씩',
  };

  const copied = snapshotHabit(habit, sourceMeta, '08:00');

  assert.equal(copied.name, '일본어 공부');
  assert.equal(copied.cadence, 'weekly');
  assert.equal(copied.target_count, 5);
  assert.equal(copied.reminder, '08:00');
  assert.equal('after' in copied.meta, false);
  assert.equal(copied.meta.timeOfDay, 'morning');
  assert.equal(copied.meta.days, 'work');
  assert.deepEqual(copied.meta.weekdays, [1, 3, 5]);
  assert.deepEqual(copied.meta.pomodoro, {
    focus: 25,
    rest: 5,
    rounds: 2,
    subjects: [
      { name: '단어', minutes: 15, app: 'com.anki', appLabel: 'Anki' },
      { name: '회화', minutes: 25 },
    ],
  });

  // Mutating originals must not leak into the snapshot.
  weekdays.push(7);
  subjects[0].name = '바뀜';
  assert.deepEqual(copied.meta.weekdays, [1, 3, 5]);
  assert.equal(copied.meta.pomodoro?.subjects?.[0].name, '단어');
});

test('resolveTaskPasteSpec on 할 일 오전 tab preserves morning time and defaults afternoon/all-day to 09:00', () => {
  const morningTask = snapshotTask(makeTask('m', {
    due_at: '2026-12-04T23:30:00Z', // 08:30 KST
    all_day: false,
    recurrence_rule: 'FREQ=DAILY',
    recurrence_local_time: '08:30:00',
  }));
  const afternoonTask = snapshotTask(makeTask('a', {
    due_at: '2026-12-05T06:00:00Z', // 15:00 KST
    all_day: false,
    recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO',
    recurrence_mode: 'completion',
    recurrence_local_time: '15:00:00',
  }));
  const allDayTask = snapshotTask(makeTask('d', {
    due_at: '2026-12-04T15:00:00Z',
    all_day: true,
  }));

  const target = { dateIso: '2026-12-06', timeSlot: 'morning' as const, timezone: 'Asia/Seoul' };

  const resMorning = resolveTaskPasteSpec(morningTask, target);
  assert.equal(resMorning.input.all_day, false);
  assert.deepEqual(localParts(resMorning.input.due_at, 'Asia/Seoul'), { date: '2026-12-06', hour: 8, minute: 30 });
  assert.equal(resMorning.input.recurrence_local_time, '08:30:00');

  const resAfternoon = resolveTaskPasteSpec(afternoonTask, target);
  assert.equal(resAfternoon.input.all_day, false);
  assert.deepEqual(localParts(resAfternoon.input.due_at, 'Asia/Seoul'), { date: '2026-12-06', hour: 9, minute: 0 });
  assert.equal(resAfternoon.input.recurrence_rule, 'FREQ=WEEKLY;BYDAY=MO');
  assert.equal(resAfternoon.input.recurrence_mode, 'completion');
  assert.equal(resAfternoon.input.recurrence_local_time, '09:00:00');

  const resAllDay = resolveTaskPasteSpec(allDayTask, target);
  assert.equal(resAllDay.input.all_day, false);
  assert.deepEqual(localParts(resAllDay.input.due_at, 'Asia/Seoul'), { date: '2026-12-06', hour: 9, minute: 0 });
  assert.equal(resAllDay.input.recurrence_local_time, null);
});

test('resolveTaskPasteSpec on 할 일 오후 tab preserves 15:00 and converts 09:00 or all-day to 14:00', () => {
  const at1500 = snapshotTask(makeTask('p1', { due_at: '2026-12-05T06:00:00Z', all_day: false }));
  const at0900 = snapshotTask(makeTask('p2', { due_at: '2026-12-05T00:00:00Z', all_day: false }));
  const allDay = snapshotTask(makeTask('p3', { due_at: '2026-12-04T15:00:00Z', all_day: true }));

  const target = { dateIso: '2026-12-06', timeSlot: 'afternoon' as const, timezone: 'Asia/Seoul' };

  assert.deepEqual(localParts(resolveTaskPasteSpec(at1500, target).input.due_at, 'Asia/Seoul'), {
    date: '2026-12-06',
    hour: 15,
    minute: 0,
  });
  assert.deepEqual(localParts(resolveTaskPasteSpec(at0900, target).input.due_at, 'Asia/Seoul'), {
    date: '2026-12-06',
    hour: 14,
    minute: 0,
  });
  const resAllDay = resolveTaskPasteSpec(allDay, target);
  assert.equal(resAllDay.input.all_day, false);
  assert.deepEqual(localParts(resAllDay.input.due_at, 'Asia/Seoul'), {
    date: '2026-12-06',
    hour: 14,
    minute: 0,
  });
});

test('resolveTaskPasteSpec on 할 일 저녁 tab preserves 21:00 and converts all-day to 19:00', () => {
  const at2100 = snapshotTask(makeTask('e1', { due_at: '2026-12-05T12:00:00Z', all_day: false }));
  const allDay = snapshotTask(makeTask('e2', { due_at: '2026-12-04T15:00:00Z', all_day: true }));
  const target = { dateIso: '2026-12-06', timeSlot: 'evening' as const, timezone: 'Asia/Seoul' };

  assert.deepEqual(localParts(resolveTaskPasteSpec(at2100, target).input.due_at, 'Asia/Seoul'), {
    date: '2026-12-06',
    hour: 21,
    minute: 0,
  });
  const resAllDay = resolveTaskPasteSpec(allDay, target);
  assert.equal(resAllDay.input.all_day, false);
  assert.deepEqual(localParts(resAllDay.input.due_at, 'Asia/Seoul'), {
    date: '2026-12-06',
    hour: 19,
    minute: 0,
  });
});

test('resolveTaskPasteSpec on 할 일 전체 tab on tomorrow preserves original clock time or all-day on tomorrow', () => {
  const timed = snapshotTask(makeTask('t1', {
    due_at: '2026-12-05T01:45:00Z', // 10:45 KST
    all_day: false,
    project_id: 'work',
    section_id: 's1',
  }));
  const allDayRepeating = snapshotTask(makeTask('t2', {
    due_at: '2026-12-04T15:00:00Z',
    all_day: true,
    recurrence_rule: 'FREQ=DAILY',
  }));

  const target = { dateIso: '2026-12-06', timeSlot: 'all' as const, timezone: 'Asia/Seoul' };

  const resTimed = resolveTaskPasteSpec(timed, target);
  assert.equal(resTimed.input.all_day, false);
  assert.deepEqual(localParts(resTimed.input.due_at, 'Asia/Seoul'), { date: '2026-12-06', hour: 10, minute: 45 });
  assert.equal(resTimed.input.project_id, 'work');
  assert.equal(resTimed.input.section_id, 's1');

  const resAllDay = resolveTaskPasteSpec(allDayRepeating, target);
  assert.equal(resAllDay.input.all_day, true);
  assert.deepEqual(localParts(resAllDay.input.due_at, 'Asia/Seoul'), { date: '2026-12-06', hour: 0, minute: 0 });
  assert.equal(resAllDay.input.recurrence_rule, 'FREQ=DAILY');
  assert.equal(resAllDay.input.recurrence_local_time, null);
});

test('resolveTaskPasteSpec on 목록 tab overrides project, handles section_id cleanly, and clears past due_at', () => {
  const datedWork = snapshotTask(makeTask('w1', {
    project_id: 'work',
    section_id: 'sec-a',
    due_at: '2026-11-20T05:00:00Z',
    all_day: false,
    recurrence_rule: 'FREQ=DAILY',
    recurrence_local_time: '14:00:00',
  }), { tagNames: ['중요'] });

  // Different project: overrides project_id, clears mismatched section_id, clears date & recurrence.
  const otherList = resolveTaskPasteSpec(datedWork, { projectId: 'personal', timezone: 'Asia/Seoul' });
  assert.equal(otherList.input.project_id, 'personal');
  assert.equal(otherList.input.section_id, null);
  assert.equal(otherList.input.due_at, null);
  assert.equal(otherList.input.all_day, false);
  assert.equal(otherList.input.recurrence_rule, null);
  assert.equal(otherList.input.recurrence_local_time, null);
  assert.deepEqual(otherList.tagNames, ['중요']);

  // Same project without sectionId: preserves original section_id.
  const sameList = resolveTaskPasteSpec(datedWork, { projectId: 'work', timezone: 'Asia/Seoul' });
  assert.equal(sameList.input.project_id, 'work');
  assert.equal(sameList.input.section_id, 'sec-a');

  // Same project with explicit sectionId: uses explicit sectionId (including null).
  const explicitSection = resolveTaskPasteSpec(datedWork, {
    projectId: 'work',
    sectionId: 'sec-b',
    timezone: 'Asia/Seoul',
  });
  assert.equal(explicitSection.input.section_id, 'sec-b');

  const unsectionedSameList = resolveTaskPasteSpec(datedWork, {
    projectId: 'work',
    sectionId: null,
    timezone: 'Asia/Seoul',
  });
  assert.equal(unsectionedSameList.input.section_id, null);

  // Inbox (projectId: null) always clears section_id even if sectionId was passed.
  const inbox = resolveTaskPasteSpec(datedWork, {
    projectId: null,
    sectionId: 'sec-stray',
    timezone: 'Asia/Seoul',
  });
  assert.equal(inbox.input.project_id, null);
  assert.equal(inbox.input.section_id, null);
});

test('resolveTaskPasteSpec on 예정 tab applies selected dateIso keeping original time', () => {
  const timed = snapshotTask(makeTask('u1', {
    due_at: '2026-12-05T07:15:00Z', // 16:15 KST
    all_day: false,
    project_id: 'study',
    section_id: 's2',
  }));
  const spec = resolveTaskPasteSpec(timed, { dateIso: '2026-12-20', timezone: 'Asia/Seoul' });
  assert.equal(spec.input.all_day, false);
  assert.deepEqual(localParts(spec.input.due_at, 'Asia/Seoul'), { date: '2026-12-20', hour: 16, minute: 15 });
  assert.equal(spec.input.project_id, 'study');
  assert.equal(spec.input.section_id, 's2');
});

test('resolveHabitPasteSpec adapts dayKindFilter and timeOfDay group overrides while preserving untouched fields', () => {
  const base = snapshotHabit(
    makeHabit('h1', { name: '독서', cadence: 'daily', target_count: 1 }),
    { timeOfDay: 'morning', days: 'work', weekdays: [1, 2, 3, 4, 5], emoji: '📚', color: 'amber', quote: '하루 20쪽' },
    '07:30',
  );

  // 쉬는 날 filter overrides days to 'rest', keeps timeOfDay 'morning'.
  const onRestFilter = resolveHabitPasteSpec(base, { dayKindFilter: 'rest', timezone: 'Asia/Seoul' });
  assert.equal(onRestFilter.meta.days, 'rest');
  assert.equal(onRestFilter.meta.timeOfDay, 'morning');
  assert.equal(onRestFilter.reminder, '07:30');
  assert.deepEqual(onRestFilter.meta.weekdays, [1, 2, 3, 4, 5]);

  // 출근하는 날 filter overrides days to 'work' on a rest-only habit.
  const restHabit = snapshotHabit(makeHabit('h2', { name: '등산' }), { days: 'rest', timeOfDay: 'evening' });
  const onWorkFilter = resolveHabitPasteSpec(restHabit, { dayKindFilter: 'work', timezone: 'Asia/Seoul' });
  assert.equal(onWorkFilter.meta.days, 'work');
  assert.equal(onWorkFilter.meta.timeOfDay, 'evening');

  // 'all' filter preserves original days.
  const onAllFilter = resolveHabitPasteSpec(restHabit, { dayKindFilter: 'all', timezone: 'Asia/Seoul' });
  assert.equal(onAllFilter.meta.days, 'rest');

  // Group header target timeOfDay overrides meta.timeOfDay; 'anytime' omits it cleanly.
  const toAfternoon = resolveHabitPasteSpec(base, {
    timeOfDay: 'afternoon',
    dayKindFilter: 'all',
    timezone: 'Asia/Seoul',
  });
  assert.equal(toAfternoon.meta.timeOfDay, 'afternoon');
  assert.equal(toAfternoon.meta.days, 'work');

  const toAnytime = resolveHabitPasteSpec(base, { timeOfDay: 'anytime', timezone: 'Asia/Seoul' });
  assert.equal(toAnytime.meta.timeOfDay, undefined);
  assert.equal('timeOfDay' in toAnytime.meta, false);
});

test('clipboardSummaryLabel, pasteLocationLabel, and pasteAutoHint format concise Korean labels', () => {
  const singleTask: ClipboardPayload = {
    kind: 'tasks',
    copiedAt: 1,
    items: [snapshotTask(makeTask('t1', { title: '독서' }))],
  };
  const multiTasks: ClipboardPayload = {
    kind: 'tasks',
    copiedAt: 1,
    items: [snapshotTask(makeTask('t1', { title: 'A' })), snapshotTask(makeTask('t2', { title: 'B' }))],
  };
  const singleHabit: ClipboardPayload = {
    kind: 'habits',
    copiedAt: 1,
    items: [snapshotHabit(makeHabit('h1', { name: '명상' }))],
  };
  const multiHabits: ClipboardPayload = {
    kind: 'habits',
    copiedAt: 1,
    items: [snapshotHabit(makeHabit('h1')), snapshotHabit(makeHabit('h2')), snapshotHabit(makeHabit('h3'))],
  };

  assert.equal(clipboardSummaryLabel(singleTask), '‘독서’');
  assert.equal(clipboardSummaryLabel(multiTasks), '할 일 2개');
  assert.equal(clipboardSummaryLabel(singleHabit), '‘명상’');
  assert.equal(clipboardSummaryLabel(multiHabits), '습관 3개');

  assert.equal(pasteLocationLabel({ dateLabel: '내일', timeSlot: 'afternoon' }), '내일 · 오후');
  assert.equal(pasteLocationLabel({ dateLabel: '오늘', timeSlot: 'morning' }), '오늘 · 오전');
  assert.equal(pasteLocationLabel({ dateLabel: '오늘', timeSlot: 'all' }), '오늘');
  assert.equal(pasteLocationLabel({ listName: '업무' }), '업무 목록');
  assert.equal(pasteLocationLabel({ listName: '업무 목록' }), '업무 목록');
  assert.equal(pasteLocationLabel({ listName: '미분류' }), '미분류');
  assert.equal(pasteLocationLabel({ timeOfDay: 'afternoon', dayKindFilter: 'rest' }), '오후 · 쉬는 날');
  assert.equal(pasteLocationLabel({ timeOfDay: 'morning' }), '아침');
  assert.equal(pasteLocationLabel({ dayKindFilter: 'work' }), '출근하는 날');
  assert.equal(pasteLocationLabel({ timeSlot: 'all', dayKindFilter: 'all' }), '');

  assert.equal(pasteAutoHint('내일 · 오후'), '내일 · 오후로 자동 설정');
  assert.equal(pasteAutoHint('오늘 · 오전'), '오늘 · 오전으로 자동 설정');
  assert.equal(pasteAutoHint('쉬는 날'), '쉬는 날로 자동 설정');
  assert.equal(pasteAutoHint('업무 목록'), '업무 목록에 추가');
  assert.equal(pasteAutoHint('미분류'), '미분류에 추가');
  assert.equal(pasteAutoHint(''), '');
});
